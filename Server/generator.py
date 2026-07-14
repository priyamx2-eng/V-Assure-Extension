import asyncio
import json
import os
import re
from typing import AsyncIterator, Dict, List, Optional, Tuple

import litellm

litellm.set_verbose = False
litellm.suppress_debug_info = True

from config.config_loader import get_config
from models import KBEntry, StepResult
from rag import EnhancedRAGEngine
from utils import setup_logger
from services.pattern_matcher import (
    get_pattern_matcher,
)

logger = setup_logger(__name__)

config = get_config()

pattern_matcher = (
    get_pattern_matcher()
)

ELEMENT_TYPE_NAMES = {
    "button": "Button",
    "link": "Link",
    "tab": "Tab",
    "menu-item": "Menu Item",
    "dropdown-option": "Option",
    "checkbox": "Checkbox",
    "radio": "Radio Button",
    "select": "Dropdown",
    "input": "Input",
    "textarea": "TextArea",
    "toggle": "Toggle",
    "file-upload": "File Upload",
    "image": "Image",
    "label": "Label",
    "icon": "Icon",
}

FORBIDDEN_WORDS = config.get(
    "prompting.forbidden_words",
    [],
)

ACTION_VERBS = config.get(
    "actions",
    {},
)

# ─────────────────────────────────────────────────────────────
# Config Helpers
# ─────────────────────────────────────────────────────────────

def get_validation_config() -> Dict:
    return config.get("validation", {})


def get_generation_config() -> Dict:
    return config.get("generation", {})


def get_prompt_config() -> Dict:
    return config.get("prompt", {})

def is_client_authoritative(entry: KBEntry) -> bool:
    """Return True when the client has marked this entry's output as authoritative.

    An entry is client-authoritative when it carries a non-empty ``output`` AND
    either:
      - ``input.source == 'client'`` (explicit marker), or
      - ``input.macro`` is truthy (macro/composite steps whose exact wording
        was pre-computed by the scrapper, e.g. binoculars / three-dot icon /
        Main Search Box sequences).

    When True, the backend MUST return ``entry.output`` byte-for-byte.
    """
    if not entry.output or not entry.output.strip():
        return False
    inp = entry.input
    source = (getattr(inp, "source", None) or "").strip().lower()
    if source == "client":
        return True
    if getattr(inp, "macro", False):
        return True
    return False


def _fingerprint_entry(entry: KBEntry) -> tuple:
    """Build a dedup fingerprint for a KBEntry.

    Uses (action, label, value, identifier) so a double-fired frontend event
    that produces two identical KBEntry objects collapses to one StepResult.
    ``timestamp-proximity`` is approximated by ignoring the timestamp entirely
    (identical action+label+value+identifier back-to-back is treated as a dup).
    """
    inp = entry.input
    return (
        (inp.action or "").strip().lower(),
        (inp.label or "").strip().lower(),
        (inp.value or inp.selectedText or "").strip().lower(),
        (getattr(inp, "elementId", None) or getattr(inp, "ariaLabel", None) or "").strip().lower(),
        (entry.output or "").strip(),
    )


def dedupe_entries(entries: List[KBEntry]) -> List[KBEntry]:
    """Remove consecutive/duplicate KBEntry objects from a single request.

    A duplicate is any entry whose fingerprint has already been seen. This is
    an explicit pass (see spec §4) run once at the top of the batch pipeline
    rather than scattered per-branch.
    """
    seen = set()
    result: List[KBEntry] = []
    for entry in entries:
        fp = _fingerprint_entry(entry)
        if fp in seen:
            logger.info("[DEDUP] Dropping duplicate entry | fp=%r", fp)
            continue
        seen.add(fp)
        result.append(entry)
    return result


def get_dynamic_template(
    action: str,
    template_key: str,
) -> Optional[str]:
    """
    Resolve dynamic template safely.
    """

    return (
        pattern_matcher.get_template_with_fallback(
            action=action,
            template_key=template_key,
        )
    )

# ─────────────────────────────────────────────────────────────
# Completion Wrapper
# ─────────────────────────────────────────────────────────────

async def safe_acompletion(
    *args,
    **kwargs,
):
    model_name = kwargs.get("model", "")
    provider = kwargs.get("custom_llm_provider")
    api_key = kwargs.get("api_key")

    if provider == "local":
        kwargs["custom_llm_provider"] = "openai"
        provider = "openai"

    # When routing to a custom/local OpenAI-compatible endpoint (api_base is set),
    # the model name must NOT carry the "openai/" prefix — litellm treats that
    # prefix as a signal to route to real OpenAI servers, ignoring api_base.
    if provider == "openai":
        api_base_val = kwargs.get("api_base", "")
        if api_base_val and model_name.startswith("openai/"):
            stripped = model_name[len("openai/"):]
            kwargs["model"] = stripped
            model_name = stripped

    if provider and provider != "bedrock" and "/" not in model_name:
        kwargs["model"] = f"{provider}/{model_name}"

    # NOTE: Bedrock AWS credentials disabled — not currently in use.
    # Uncomment if you need to use AWS Bedrock as an LLM provider.
    # if (
    #     model_name.startswith("bedrock/")
    #     and api_key
    #     and ":" in api_key
    # ):
    #     parts = api_key.split(":")
    #     kwargs["aws_access_key_id"] = parts[0].strip()
    #     kwargs["aws_secret_access_key"] = parts[1].strip()
    #     kwargs["aws_region_name"] = (
    #         parts[2].strip()
    #         if len(parts) >= 3
    #         else os.getenv("AWS_REGION_NAME", "us-east-1")
    #     )
    #     kwargs["api_key"] = None

    generation_config = get_generation_config()

    max_retries = generation_config.get(
        "max_retries",
        8,
    )

    retry_backoff_base = generation_config.get(
        "retry_backoff_base",
        2,
    )

    default_wait_time = generation_config.get(
        "default_wait_time",
        2,
    )

    for attempt in range(max_retries):
        try:
            return await litellm.acompletion(
                *args,
                **kwargs,
            )

        except Exception as exc:
            error_message = str(exc).lower()

            retryable = any(
                keyword in error_message
                for keyword in [
                    "429",
                    "ratelimit",
                    "rate_limit",
                    "timeout",
                    "temporarily unavailable",
                    "overloaded",
                ]
            )

            if not retryable:
                logger.error("Non-retryable error: %s", exc)
                raise

            if attempt == max_retries - 1:
                logger.error("Max retries (%s) exceeded for %s", max_retries, model_name)
                raise

            wait_time = default_wait_time

            match = re.search(
                r"try again in\s*([0-9.]+)\s*s?",
                str(exc),
                re.IGNORECASE,
            )

            if match:
                try:
                    wait_time = float(match.group(1)) + 0.3
                except ValueError:
                    pass
            else:
                wait_time = (retry_backoff_base**attempt) * default_wait_time

            logger.warning(
                "Rate limit hit for %s. Retrying in %.2fs (Attempt %d/%d)",
                model_name, wait_time, attempt + 1, max_retries,
            )

            await asyncio.sleep(wait_time)


# ─────────────────────────────────────────────────────────────
# Sanitization
# ─────────────────────────────────────────────────────────────


def sanitize_llm_output(
    raw_text: str,
) -> Optional[str]:
    """Sanitize LLM output with multi-line rejection.

    If the raw LLM response contains more than 2 non-empty lines it is
    treated as an explanatory/verbose response and rejected (returns None)
    so the caller can fall back to template/deterministic output.

    Returns the sanitized single sentence, or None on rejection.
    """
    if not raw_text:
        return None

    non_empty_lines = [
        line.strip()
        for line in raw_text.split("\n")
        if line.strip()
    ]

    if len(non_empty_lines) > 2:
        logger.warning(
            "[LLM-REJECT] Multi-line LLM output (%d lines) — falling back | first_line=%r",
            len(non_empty_lines),
            non_empty_lines[0][:80] if non_empty_lines else "",
        )
        return None

    sanitized = sanitize_output(raw_text)
    return sanitized if sanitized else None

def sanitize_output(
    text: str,
) -> str:
    """Clean LLM output to a plain, professional test step sentence.

    Removes:
    - Markdown comment lines (# ...)
    - Markdown code fences (``` ...)
    - Bold/italic markers (**, __)
    - Step number prefixes (1., Step 1:)
    - Leading/trailing quotes
    - Curly-quote characters
    - Extra whitespace
    """

    if not text:
        return ""

    # Strip each line individually: remove markdown comment lines and
    # code-fence lines entirely, then reassemble.
    clean_lines = []
    for line in text.split("\n"):
        stripped = line.strip()
        # Drop lines that are pure markdown artifacts
        if stripped.startswith("#"):
            continue
        if stripped.startswith("```"):
            continue
        if not stripped:
            continue
        clean_lines.append(stripped)

    text = " ".join(clean_lines) if clean_lines else ""

    if not text:
        return ""

    # Remove bold/italic markdown markers
    text = re.sub(r"\*{1,2}", "", text)
    text = re.sub(r"_{1,2}", " ", text)

    # Remove step-number prefixes
    text = re.sub(
        r"^step\s*\d*[\.:\)]?\s*",
        "",
        text,
        flags=re.IGNORECASE,
    )
    text = re.sub(
        r"^[\d]+[\.:\)]\s*",
        "",
        text,
    )

    # Strip surrounding quotes
    text = text.strip("\"'")

    # Normalise curly quotes
    text = re.sub(
        r"'([^']+)'",
        r"'\1'",
        text,
    )

    # Collapse internal whitespace
    text = " ".join(text.split())

    # Ensure the sentence ends with exactly one period
    text = text.rstrip(".")
    if text and not text.endswith(("?", "!")):
        text += "."

    # Capitalise first character
    if text:
        text = text[0].upper() + text[1:]

    return text


# ─────────────────────────────────────────────────────────────
# Validation
# ─────────────────────────────────────────────────────────────

def validate_output(
    text: str,
    action: str,
    label: str,
    value: str = "",
) -> Tuple[bool, float, str]:
    """Validate a generated step sentence against quality rules.

    Returns (is_valid, confidence_score, reason_string).
    """

    validation_config = get_validation_config()

    min_word_count = validation_config.get("min_word_count", 2)
    max_word_count = validation_config.get("max_word_count", 60)  # raised: T12 is 2 lines
    min_threshold = validation_config.get("min_confidence_threshold", 0.55)

    if not text:
        return (False, 0.0, "Empty output")

    text_lower = text.lower()
    score = 0.5
    reasons = []

    # ── Action-verb check ──────────────────────────────────────────────────
    valid_start = False
    expected_verbs = ACTION_VERBS.get(action.lower(), [])

    # select can also start with "Enter" (searchable dropdown path)
    if action.lower() == "select":
        expected_verbs = expected_verbs + ACTION_VERBS.get("enter", [])

    # memory and generation actions have their own verb lists
    if action.lower() in ("memory_store", "memory_fetch"):
        expected_verbs = ACTION_VERBS.get(action.lower(), ["Fetch", "Store", "Create"])

    for verb in expected_verbs:
        if text.startswith(verb):
            valid_start = True
            score += 0.20
            break

    if not valid_start:
        return (False, 0.0, "Invalid action verb")

    # ── Forbidden words ────────────────────────────────────────────────────
    for forbidden in FORBIDDEN_WORDS:
        term = forbidden.strip().lower()
        if not term:
            continue
        if term.isalnum():
            pattern = rf"\b{re.escape(term)}\b"
            if re.search(pattern, text_lower):
                return (False, 0.0, f"Forbidden word: {forbidden}")
        else:
            if term in text_lower:
                return (False, 0.0, f"Forbidden word: {forbidden}")

    # ── Label match ────────────────────────────────────────────────────────
    label_lower = label.lower()
    if label_lower in text_lower:
        score += 0.20
        reasons.append("Label matched")

    # ── Value match (no longer requires << >> wrapper) ─────────────────────
    if value:
        if value.lower() in text_lower:
            score += 0.20
            reasons.append("Value matched")
        # NOTE: the old rule that forced <<value>> wrapping for enter actions
        # has been removed.  The new standard templates use single-quoted
        # values: Enter '132324' in the Title Input Field.

    # ── Word count ────────────────────────────────────────────────────────
    word_count = len(text.split())
    if min_word_count <= word_count <= max_word_count:
        score += 0.10
    else:
        score -= 0.10

    if text.endswith("."):
        score += 0.05

    score = max(0.0, min(1.0, score))

    return (
        score >= min_threshold,
        score,
        " | ".join(reasons) if reasons else "Valid",
    )


# ─────────────────────────────────────────────────────────────
# Candidate Extraction
# ─────────────────────────────────────────────────────────────

def extract_candidate_lines(
    raw_output: str,
) -> List[str]:

    lines = [
        line.strip()
        for line in raw_output.split("\n")
        if line.strip()
    ]

    candidates = []

    for line in lines[:3]:

        cleaned = sanitize_output(
            line
        )

        if (
            cleaned
            and len(cleaned) > 4
        ):
            candidates.append(
                cleaned
            )

    return candidates


# ─────────────────────────────────────────────────────────────
# Prompt Builder
# ─────────────────────────────────────────────────────────────

def build_enhanced_prompt(
    entry: KBEntry,
    rag_examples: List[str],
    previous_steps: List[str],
    dynamic_examples: Optional[List[str]] = None,
    context_summary: str = "",
    template_string: Optional[str] = None,
    is_navbar: bool = False,
) -> str:
    """
    Build the LLM prompt for a single step generation.

    When is_navbar=True this function is NOT called — the caller returns
    the deterministic navbar output directly.  The parameter is kept as
    a guard in case the function is invoked directly elsewhere.
    """
    if is_navbar:
        return f"Click on {entry.input.label} from navbar."

    prompt_config = get_prompt_config()
    inp = entry.input

    interaction_lines = [
        f"Action Type: {inp.action}",
        f"UI Element Label: '{inp.label}'",
    ]

    if inp.value:
        interaction_lines.append(f"Text Entered: '{inp.value}'")
    if inp.selectedText:
        interaction_lines.append(f"Option Selected: '{inp.selectedText}'")
    if inp.placeholder:
        interaction_lines.append(f"Placeholder: '{inp.placeholder}'")
    if inp.dropdownLabel:
        interaction_lines.append(f"Dropdown Context: '{inp.dropdownLabel}'")
    if inp.ariaLabel:
        interaction_lines.append(f"ARIA Label: '{inp.ariaLabel}'")

    interaction_block = "\n".join(interaction_lines)

    mandatory_context_section = ""
    if rag_examples:
        if rag_examples and isinstance(rag_examples[0], dict):
            lines = []
            for i, ex in enumerate(rag_examples, 1):
                inp_parts = [f"action={ex.get('action', '')}", f"label={ex.get('label', '')}"]
                if ex.get("value"):
                    inp_parts.append(f"value={ex['value']}")
                inp_str = ", ".join(inp_parts)
                lines.append(f"{i}. [{inp_str}] → {ex.get('output', '')}")
            examples_text = "\n".join(lines)
        else:
            examples_text = "\n".join(
                f"{i + 1}. {example}"
                for i, example in enumerate(rag_examples)
            )
        mandatory_context_section = (
            "\nMANDATORY CONTEXT FROM KNOWLEDGE BASE:\n"
            "The following are verified input→output examples from this system. "
            "Each entry shows [what triggered the action] → [the exact output produced]. "
            "Your output MUST follow the exact same phrasing, style, and structure. "
            "Do NOT deviate from these patterns.\n"
            f"{examples_text}\n"
        )

    dynamic_section = ""
    if dynamic_examples:
        dynamic_text = "\n".join(
            f"{i + 1}. {example}"
            for i, example in enumerate(
                dynamic_examples
                )
            )
        dynamic_section = (
            "\nDYNAMIC TEMPLATE EXAMPLES:\n"
            f"{dynamic_text}\n"
        )

    prev_section = ""
    if previous_steps:
        previous_steps_text = "\n".join(
            f"{i + 1}. {step}"
            for i, step in enumerate(previous_steps[-5:])
        )
        prev_section = f"\nPREVIOUS STEPS:\n{previous_steps_text}\n"

    context_section = ""
    if context_summary:
        context_section = f"\nCONTEXT SUMMARY:\n{context_summary}\n"

    critical_rules = "\n".join(prompt_config.get("critical_rules", []))
    system_instruction = prompt_config.get(
        "system_instruction",
        "You are an expert Veeva Vault test automation engineer. Your task is to convert a UI interaction into ONE precise, professional test step."
    )

    draft = entry.output or ""
    subst = {
        "value":  inp.value or "",
        "label":  inp.label or "",
        "option": inp.selectedText or "",
    }
    for k, v in subst.items():
        if v:
            draft = draft.replace(f"{{{k}}}", v)
            draft = draft.replace(f"<<{k}>>", v)

    format_section = ""
    if template_string:
        format_section = f"\nREQUIRED TEMPLATE FORMAT:\n{template_string}\n"

    prompt = f"""{system_instruction}

CRITICAL RULES (violating ANY rule = failure):
{critical_rules}
{context_section}
{mandatory_context_section}
{dynamic_section}
{format_section}
{prev_section}
CURRENT INTERACTION:
{interaction_block}
DRAFT (may be inaccurate or poorly formatted):
{draft}
YOUR TASK: Generate ONE perfect test step following all rules above. \
If MANDATORY CONTEXT is provided above, your answer MUST match the style \
and phrasing of those examples.
OUTPUT (one sentence only, no prefix, no explanation):""".strip()

    logger.debug(
        "[PROMPT] Final prompt sent to LLM (first 1500 chars):\n%s",
        prompt[:1500],
    )

    return prompt


# ─────────────────────────────────────────────────────────────
# Template Generation
# ─────────────────────────────────────────────────────────────

def try_template_generation(
    entry: KBEntry,
) -> Optional[str]:
    """Attempt to build the output from a deterministic template, bypassing the LLM.

    Returns the formatted string if a template matched, or None to fall through
    to full LLM generation.
    """

    inp = entry.input
    action = inp.action.lower()
    label = inp.label or ""
    value = inp.value or ""
    selected = inp.selectedText or ""

    try:

        # ── T14: Navigate Back ──────────────────────────────────────────────
        if action in ("navigate", "navigate_back") and label.lower() in ("navigate back", "back"):
            return "Navigate Back"

        # ── T16: Reload Page ────────────────────────────────────────────────
        if action in ("navigate", "reload") and label.lower() in ("reload page", "reload", "refresh"):
            return "Reload Page"

        # ── T8: Screenshot ──────────────────────────────────────────────────
        if action == "screenshot":
            return "Capture Page Screenshot"

        # ── T3: Upload ──────────────────────────────────────────────────────
        if action == "upload":
            file_path = getattr(inp, "filename", None) or value
            section = getattr(inp, "dropdownParent", None) or getattr(inp, "section", None) or getattr(inp, "context", "Upload Files")
            return f"Upload '{file_path}' to the {section} section."

        # ── T10: Clear ──────────────────────────────────────────────────────
        if action == "clear":
            field_type = "TextArea" if getattr(inp, "tag", "") == "textarea" else "Input"
            return f"Clear {label} {field_type} field"

        # ── T11: Keyboard Key ────────────────────────────────────────────────
        if action == "keyboard_key" or action == "keydown":
            return f"Click {label} key"

        # ── T2: Memory Fetch ────────────────────────────────────────────────
        if action == "memory_fetch":
            key = label
            return f"Fetch the '{key}' value from the memory"

        # ── T1: Memory Store (from UI / page) ───────────────────────────────
        if action == "memory_store":
            # The KB entry's output already contains the correct sentence from
            # the client-side StepFactory — use it verbatim.
            if entry.output:
                return entry.output
            # Fallback: generic store sentence
            source_label = getattr(inp, "sourceLabel", "value")
            return f"Fetch the {source_label} value from the page by storing it with the key '{label}'"

        # ── T7: Validation / Verify ─────────────────────────────────────────
        if action in ("validation", "customevalidation", "elementpresence"):
            if entry.output:
                return entry.output
            return f"Verify that the '{label}' is displayed."

        # ── Navigation with  '>' (breadcrumb) ───────────────────────────────
        if action == "click" and ">" in label:
            template = get_dynamic_template(action="click", template_key="navigate_to")
            if template:
                return template.format(label=label)

        # ── T4: Enter / Input ───────────────────────────────────────────────
        if action in ("enter", "input", "type") and value:
            field_type = "textarea" if getattr(inp, "tag", "") == "textarea" else "Input"
            return f"Enter '{value}' in the {label} {field_type} field."

        # ── T9: Dropdown Select ──────────────────────────────────────────────
        if action == "select" and selected:
            kind = getattr(inp, "dropdownKind", None)
            parent = getattr(inp, "dropdownLabel", None) or label
            
            if kind == "vault":
                return f"Select '{selected}' from select a vault dropdown"
            elif kind == "tabcollection":
                return f"Select '{selected}' from Tab Collection Dropdown"
            elif kind == "userprofile":
                return f"Select '{selected}' from User Profile Dropdown"
            elif kind == "navbar_link":
                return f"Select '{selected}' from navbar dropdown"
            elif kind == "navbar":
                return f"Select '{selected}' from the '{parent}' dropdown"
            elif kind == "listbox":
                return f"Select '{selected}' from the {parent} Dropdown field."
            elif kind == "input-linked":
                return f"Select '{selected}' from the {parent} field"
                
            return f"Select '{selected}' from the {parent} Dropdown field."

        # ── T5: Click ────────────────────────────────────────────────────────
        if action == "click":
            # If the frontend explicitly marks this as a macro step, trust its output entirely
            if getattr(inp, "macro", False) and entry.output:
                return entry.output
                
            dropdown_parent = getattr(inp, "dropdownLabel", None) or getattr(inp, "section", None)
            el_type = ELEMENT_TYPE_NAMES.get(getattr(inp, "elementType", ""), "")
            
            if dropdown_parent:
                return f"Click on {label} {el_type} under {dropdown_parent} Section.".replace("  ", " ").replace(" Section Section.", " Section.")
            if el_type:
                return f"Click {label} {el_type}".strip()
            return f"Click {label}"

    except Exception:
        logger.exception("Dynamic template generation failed")

    return None


# ─────────────────────────────────────────────────────────────
# Single Step Generation
# ─────────────────────────────────────────────────────────────

_generation_config = get_generation_config()
_validation_config = get_validation_config()
_rag_config = config.get("rag", {})
_template_confidence = _validation_config.get("template_confidence_threshold", 0.80)

async def generate_single_step(
    entry: KBEntry,
    rag: EnhancedRAGEngine,
    api_key: str,
    model: str,
    provider: str,
    api_base: Optional[str] = None,
    temperature: float = 0.12,
    previous_steps: Optional[List[str]] = None,
    generation_mode: str = "llm",
) -> StepResult:

    previous_steps = previous_steps or []
    inp = entry.input
    action_lower = inp.action.lower()

    # ── Priority 1: Client-authoritative output (highest priority) ──────
    # When the client/scrapper has pre-computed the exact output string
    # (e.g. dropdown labels resolved via the decision tree, radio button
    # labels, binoculars/three-dot icon clicks, Main Search Box sequences)
    # pass it through byte-for-byte — no sanitization, no LLM.
    if is_client_authoritative(entry):
        logger.info(
            "[CLIENT] Passing through client-authoritative output | label=%r | source=%r macro=%r",
            inp.label,
            getattr(inp, "source", None),
            getattr(inp, "macro", None),
        )
        return StepResult(
            step=1, name=entry.name, original_output=entry.output,
            enhanced_output=entry.output,  # byte-for-byte, NO sanitize
            action=inp.action, label=inp.label, value=inp.value,
            userStep=inp.userStep, rag_context_used=[], confidence=1.0,
            validation_reason="client_authoritative",
            generated_by="client",
        )

    # ── Priority 2: Deterministic fast-paths (no LLM needed) ───────────

    # Context-based fast paths (navbar / tab collection menu)
    _CONTEXT_FORMATS = {
        "navbar":              "Click on {label} from navbar.",
        "tab_collection_menu": "Click on {label} from tab collection menu.",
    }
    _ctx = getattr(inp, "context", None)
    if _ctx in _CONTEXT_FORMATS:
        _raw_output = _CONTEXT_FORMATS[_ctx].format(label=inp.label)
        fast_output = sanitize_output(_raw_output)
        logger.info(
            "[FAST-PATH] context=%r | label=%r | output=%r",
            _ctx, inp.label, fast_output,
        )
        return StepResult(
            step=1, name=entry.name, original_output=entry.output,
            enhanced_output=fast_output, action=inp.action,
            label=inp.label, value=inp.value, userStep=inp.userStep,
            rag_context_used=[], confidence=1.0,
            validation_reason=f"{_ctx}_fast_path",
            generated_by="fast_path",
        )

    # Action-based fast paths — these actions ALWAYS use a fixed template;
    # sending them to the LLM would only risk hallucination or reformatting.
    _ACTION_FAST_PATHS = {
        "screenshot":       "Capture Page Screenshot",
        "navigate_back":    "Navigate Back",
        "reload":           "Reload Page",
        "reload_page":      "Reload Page",
    }
    if action_lower in _ACTION_FAST_PATHS:
        fast_output = _ACTION_FAST_PATHS[action_lower]
        logger.info("[FAST-PATH] action=%r | output=%r", action_lower, fast_output)
        return StepResult(
            step=1, name=entry.name, original_output=entry.output,
            enhanced_output=fast_output, action=inp.action,
            label=inp.label, value=inp.value, userStep=inp.userStep,
            rag_context_used=[], confidence=1.0,
            validation_reason=f"{action_lower}_fast_path",
            generated_by="fast_path",
        )

    # Memory fetch: always deterministic from the key name
    if action_lower == "memory_fetch":
        fast_output = f"Fetch the '{inp.label}' value from the memory"
        logger.info("[FAST-PATH] memory_fetch | label=%r | output=%r", inp.label, fast_output)
        return StepResult(
            step=1, name=entry.name, original_output=entry.output,
            enhanced_output=fast_output, action=inp.action,
            label=inp.label, value=inp.value, userStep=inp.userStep,
            rag_context_used=[], confidence=1.0,
            validation_reason="memory_fetch_fast_path",
            generated_by="fast_path",
        )

    # Memory store: the client already produced the correct sentence — trust it
    if action_lower == "memory_store" and entry.output:
        logger.info("[FAST-PATH] memory_store | label=%r | output=%r", inp.label, entry.output)
        return StepResult(
            step=1, name=entry.name, original_output=entry.output,
            enhanced_output=entry.output,  # byte-for-byte, NO sanitize
            action=inp.action, label=inp.label, value=inp.value,
            userStep=inp.userStep, rag_context_used=[], confidence=1.0,
            validation_reason="memory_store_fast_path",
            generated_by="fast_path",
        )

    # Validation/verify steps: trust the client-produced sentence verbatim
    if action_lower in ("validation", "customevalidation", "elementpresence") and entry.output:
        logger.info("[FAST-PATH] validation | label=%r | output=%r", inp.label, entry.output)
        return StepResult(
            step=1, name=entry.name, original_output=entry.output,
            enhanced_output=entry.output,  # byte-for-byte, NO sanitize
            action=inp.action, label=inp.label, value=inp.value,
            userStep=inp.userStep, rag_context_used=[], confidence=1.0,
            validation_reason="validation_fast_path",
            generated_by="fast_path",
        )

    # ── Priority 3: Template generation (deterministic, no LLM) ────────
    template_result = try_template_generation(entry)

    if template_result:
        # Trust the deterministic template matcher — it only returns when
        # it has an exact match.  Run validation for logging/metadata only;
        # accept the result regardless of score to avoid unnecessary LLM calls.
        cleaned_template = sanitize_output(template_result)
        _is_valid, t_score, t_reason = validate_output(
            text=cleaned_template,
            action=inp.action,
            label=inp.label,
            value=inp.value or inp.selectedText or "",
        )

        logger.info(
            "[TEMPLATE] Accepted template result | label=%r | score=%.3f | output=%r",
            inp.label, t_score, cleaned_template[:80],
        )
        return StepResult(
            step=1,
            name=entry.name,
            original_output=entry.output,
            enhanced_output=cleaned_template,
            action=inp.action,
            label=inp.label,
            value=inp.value,
            userStep=inp.userStep,
            rag_context_used=[],
            confidence=round(max(t_score, 0.80), 3),  # floor at 0.80 for trusted templates
            validation_reason=f"template | {t_reason}",
            generated_by="template",
        )

    # ── Priority 4: Full LLM generation path ────────────────────────────
    # When generation_mode == "no_llm", skip the LLM entirely and return
    # the best deterministic result available (entry.output fallback).
    if generation_mode == "no_llm":
        fallback_output = entry.output or f"{inp.action.capitalize()} {inp.label}"
        logger.info(
            "[NO-LLM] Skipping LLM (generation_mode=no_llm) | label=%r | fallback=%r",
            inp.label, fallback_output[:80],
        )
        return StepResult(
            step=1,
            name=entry.name,
            original_output=entry.output,
            enhanced_output=fallback_output,
            action=inp.action,
            label=inp.label,
            value=inp.value,
            userStep=inp.userStep,
            rag_context_used=[],
            confidence=0.5,
            validation_reason="no_llm_fallback",
            generated_by="template",  # best-effort deterministic
        )

    logger.debug(
        "[RAG] Pre-retrieval | action=%r label=%r value=%r",
        inp.action,
        inp.label,
        inp.value or inp.selectedText or "",
    )

    rag_examples = []
    dynamic_examples = pattern_matcher.get_template_examples(
        action=inp.action,
    )

    if rag:
        try:
            rag_examples = rag.retrieve_with_context(
                action=inp.action,
                label=inp.label,
                value=inp.value or inp.selectedText or "",
                top_k=_rag_config.get("top_k", 5),
                diversity_weight=_rag_config.get("diversity_weight", 0.3),
            )
            logger.info(
                "[RAG] Retrieved %d example(s) for label=%r action=%r",
                len(rag_examples),
                inp.label,
                inp.action,
            )
        except Exception:
            logger.exception("RAG retrieval failed")

    candidate_outputs = []

    prompt = build_enhanced_prompt(
        entry=entry,
        rag_examples=rag_examples,
        previous_steps=previous_steps,
        dynamic_examples=dynamic_examples,
        template_string=template_result,
    )

    num_candidates = _generation_config.get("num_candidates", 1)

    for _ in range(num_candidates):
        try:
            response = await safe_acompletion(
                model=model,
                custom_llm_provider=provider,
                api_key=api_key,
                api_base=api_base,
                temperature=temperature,
                messages=[{"role": "user", "content": prompt}],
            )

            content = response.choices[0].message.content

            if content:
                # Apply multi-line rejection: if the LLM returned verbose
                # output (explanations, markdown, etc.) reject it entirely.
                cleaned_llm = sanitize_llm_output(content)
                if cleaned_llm:
                    candidate_outputs.append(cleaned_llm)
                else:
                    # sanitize_llm_output rejected it — try extracting
                    # individual candidate lines as a last resort.
                    candidate_outputs.extend(extract_candidate_lines(content))

        except Exception:
            logger.exception("Generation failed")

    best_output = entry.output
    best_score = 0.0
    best_reason = "fallback"

    for candidate in candidate_outputs:
        cleaned = sanitize_output(candidate)
        is_valid, score, reason = validate_output(
            text=cleaned,
            action=inp.action,
            label=inp.label,
            value=inp.value or inp.selectedText or "",
        )

        if score > best_score:
            best_output = cleaned
            best_score = score
            best_reason = reason

    logger.info(
        "[GEN] Step complete | label=%r | score=%.3f | reason=%s | output=%r",
        inp.label,
        best_score,
        best_reason,
        best_output[:80] if best_output else "",
    )

    return StepResult(
        step=1,
        name=entry.name,
        original_output=entry.output,
        enhanced_output=best_output,
        action=inp.action,
        label=inp.label,
        value=inp.value,
        userStep=inp.userStep,
        rag_context_used=rag_examples,
        confidence=round(best_score, 3),
        validation_reason=best_reason,
        generated_by="llm",
    )


# ─────────────────────────────────────────────────────────────
# Batch Generation (with concurrency)
# ─────────────────────────────────────────────────────────────

async def run_batch_enhanced(
    entries: List[KBEntry],
    rag: EnhancedRAGEngine,
    api_key: str,
    model: str,
    provider: str,
    api_base: Optional[str] = None,
    temperature: float = 0.12,
    use_multi_candidate: bool = True,
    generation_mode: str = "llm",
) -> List[StepResult]:

    max_parallel = _generation_config.get("max_parallel_generations", 5)
    semaphore = asyncio.Semaphore(max_parallel)

    async def _generate_one(index: int, entry: KBEntry) -> StepResult:
        async with semaphore:
            result = await generate_single_step(
                entry=entry,
                rag=rag,
                api_key=api_key,
                model=model,
                provider=provider,
                api_base=api_base,
                temperature=temperature,
                previous_steps=[],  # parallel steps can't have sequential context
                generation_mode=generation_mode,
            )
            result.step = index + 1
            return result

    results = await asyncio.gather(
        *[_generate_one(i, entry) for i, entry in enumerate(entries)]
    )

    return list(results)



# ─────────────────────────────────────────────────────────────
# Streaming Generation
# ─────────────────────────────────────────────────────────────

async def run_streaming_enhanced(
    entries: List[KBEntry],
    rag: EnhancedRAGEngine,
    api_key: str,
    model: str,
    provider: str,
    api_base: Optional[str] = None,
    temperature: float = 0.12,
    generation_mode: str = "llm",
) -> AsyncIterator[str]:

    previous_steps: List[
        str
    ] = []

    for index, entry in enumerate(
        entries
    ):

        result = (
            await generate_single_step(
                entry=entry,
                rag=rag,
                api_key=api_key,
                model=model,
                provider=provider,
                api_base=api_base,
                temperature=temperature,
                previous_steps=previous_steps,
                generation_mode=generation_mode,
            )
        )

        result.step = index + 1

        previous_steps.append(
            result.enhanced_output
        )

        payload = {
            "step": result.step,
            "name": result.name,
            "enhanced_output": (
                result.enhanced_output
            ),
            "confidence": (
                result.confidence
            ),
            "generated_by": (
                result.generated_by
            ),
        }

        yield (
            f"data: "
            f"{json.dumps(payload)}\n\n"
        )

    yield 'data: {"done": true}\n\n'