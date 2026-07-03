"""
Prompt Evaluation Script — Frankfurt Urban 3D
Testet den System-Prompt mit 36 Testfaellen und misst die Zuverlaessigkeit.

Ausfuehren:
    cd /home/tahira/Public/freelancing/Git_projekte/frankfurt-urban-3d
    python eval/run_eval.py
"""

import json
import os
import sys
import time
from pathlib import Path

from dotenv import load_dotenv
from groq import Groq

# .env aus dem Projekt-Root laden
load_dotenv(Path(__file__).parent.parent / ".env")

# System-Prompt aus dem Backend importieren
sys.path.insert(0, str(Path(__file__).parent.parent))
from backend.main import SYSTEM_PROMPT, parse_llm_response

GROQ_MODEL      = "llama-3.3-70b-versatile"
GROQ_MAX_TOKENS = 300
TEST_FILE       = Path(__file__).parent / "test_cases.json"

client = Groq(api_key=os.getenv("GROQ_API_KEY"))


def call_llm(message: str) -> dict:
    response = client.chat.completions.create(
        model=GROQ_MODEL,
        max_tokens=GROQ_MAX_TOKENS,
        messages=[
            {"role": "system", "content": SYSTEM_PROMPT},
            {"role": "user",   "content": message},
        ],
    )
    raw = response.choices[0].message.content.strip()
    return parse_llm_response(raw)


def get_first_action(data: dict) -> tuple[str | None, dict]:
    """Gibt die erste Aktion und ihre Parameter aus der LLM-Antwort zurueck."""
    actions = data.get("actions", [])
    if not actions:
        return None, {}
    first = actions[0]
    return first.get("action"), first.get("params", {})


def check_param_value(params: dict, expect: dict) -> tuple[bool, str]:
    """
    Prueft ob die Parameter den Erwartungen entsprechen.
    expect kann enthalten:
      - "key":         der erwartete Parameterschluessel (z.B. "minValue")
      - "value_exact": das LLM muss genau diesen Zahlenwert zurueckgeben
    """
    if not expect:
        return True, ""

    expected_key = expect.get("key")
    if expected_key and expected_key not in params:
        actual_keys = list(params.keys())
        return False, f"Erwarteter Key '{expected_key}' fehlt. Tatsaechlich: {actual_keys}"

    if expected_key and expected_key in params:
        value = params[expected_key]
        exact = expect.get("value_exact")
        if exact is not None and value != exact:
            return False, f"Wert {value} falsch — LLM soll exakt {exact} zurueckgeben"

    return True, ""


def evaluate_single(test: dict, data: dict) -> tuple[bool, str]:
    """Bewertet einen einzelnen Testfall. Gibt (passed, reason) zurueck."""

    # Multi-Action-Tests
    if "expect_actions" in test:
        actions = [a.get("action") for a in data.get("actions", [])]
        for expected in test["expect_actions"]:
            if expected not in actions:
                return False, f"Aktion '{expected}' fehlt. Tatsaechlich: {actions}"
        return True, ""

    first_action, params = get_first_action(data)
    expected_action = test.get("expect_action")

    # Kein Aktion erwartet
    if expected_action is None:
        if first_action is not None:
            return False, f"Keine Aktion erwartet, aber '{first_action}' zurueckgegeben"
        return True, ""

    # Falsche Aktion
    if first_action != expected_action:
        return False, f"Erwartet '{expected_action}', erhalten '{first_action}'"

    # Parameter pruefen
    expect_params = test.get("expect_params", {})
    ok, reason = check_param_value(params, expect_params)
    if not ok:
        return False, reason

    return True, ""


def run_evaluation():
    tests = json.loads(TEST_FILE.read_text())
    results = []

    print(f"\nStarte Evaluation mit {len(tests)} Testfaellen...\n")
    print(f"{'ID':<12} {'Kategorie':<20} {'Status':<8} Details")
    print("-" * 75)

    for test in tests:
        try:
            data = call_llm(test["input"])
            passed, reason = evaluate_single(test, data)
        except Exception as e:
            passed, reason = False, f"Exception: {e}"

        status = "PASS" if passed else "FAIL"
        detail = reason if not passed else ""
        print(f"{test['id']:<12} {test['category']:<20} {status:<8} {detail}")

        results.append({
            "id":       test["id"],
            "category": test["category"],
            "input":    test["input"],
            "passed":   passed,
            "reason":   reason,
        })

        # Kurze Pause um Groq Rate Limit zu vermeiden (30 req/min)
        time.sleep(2.1)

    # Zusammenfassung
    total   = len(results)
    passed  = sum(1 for r in results if r["passed"])
    failed  = total - passed
    score   = (passed / total) * 100

    print("\n" + "=" * 75)
    print(f"ERGEBNIS: {passed}/{total} bestanden ({score:.1f}%)")
    print("=" * 75)

    # Ergebnisse nach Kategorie
    categories = {}
    for r in results:
        cat = r["category"]
        if cat not in categories:
            categories[cat] = {"total": 0, "passed": 0}
        categories[cat]["total"] += 1
        if r["passed"]:
            categories[cat]["passed"] += 1

    print("\nNach Kategorie:")
    for cat, stats in sorted(categories.items()):
        p = stats["passed"]
        t = stats["total"]
        bar = "OK" if p == t else "TEILWEISE" if p > 0 else "FEHLER"
        print(f"  {cat:<22} {p}/{t}  {bar}")

    # Fehlgeschlagene Tests anzeigen
    failures = [r for r in results if not r["passed"]]
    if failures:
        print(f"\nFehlgeschlagene Tests ({len(failures)}):")
        for r in failures:
            print(f"  [{r['id']}] \"{r['input']}\"")
            print(f"         Grund: {r['reason']}")

    # Ergebnisse als JSON speichern
    output_file = Path(__file__).parent / "eval_results.json"
    output_file.write_text(json.dumps({
        "score":      round(score, 1),
        "passed":     passed,
        "total":      total,
        "categories": categories,
        "details":    results,
    }, indent=2, ensure_ascii=False))
    print(f"\nDetaillierte Ergebnisse gespeichert: {output_file}")

    return score


if __name__ == "__main__":
    run_evaluation()
