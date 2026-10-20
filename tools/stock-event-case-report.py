"""Render reviewed historical case evidence; never infer causation or prediction."""
import argparse
import hashlib
import json
import math
from pathlib import Path


def cell(value):
    return str(value).replace("|", "\\|").replace("\n", " ")


def number(value, suffix=""):
    if isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value):
        return f"{value:,.2f}{suffix}"
    return "ડેટા મળ્યો નથી"


def render(pack):
    lines = [
        "# મોટી ઘટનાઓ: સમાચાર અને ભાવની તપાસ",
        "",
        f"સ્રોતોની સમીક્ષા: {pack.get('reviewedOn', 'ડેટા મળ્યો નથી')}",
        "",
        "| Prediction score 1–10 | દિશા | નિર્ણય |",
        "|---|---|---|",
        "| માપવાનું બાકી | ± | WAIT |",
        "",
        "આ જૂની ઘટનાઓ પછી પસંદ કરેલા ઉદાહરણો છે. આગાહી સફળ થઈ હતી એવો પુરાવો નથી. "
        "ભાવનો ફેરફાર અગાઉના closeથી છે; corporate actionsનું સંપૂર્ણ adjustment બાકી છે. "
        "આ stock return છે, option return કે trade P&L નથી.",
        "",
        "ઘટના પહેલાં સાચા સમયનો OI/volume વધારો મળે → નિયંત્રણ દિવસો સાથે સરખાવો → વધારાનો લાભ છે કે નહીં તપાસો.",
        "",
        "વધારો ન મળે / સમય અજાણ્યો / contract બદલાય → ડેટા અધૂરો ગણો → WAIT.",
        "",
        "ભાવની મોટી ચાલ + સંબંધિત સમાચાર → સંભવિત સમજણ → સમાચાર જ એકમાત્ર કારણ હતા એવો દાવો નહીં.",
        "",
    ]
    for case in pack.get("cases", []):
        lines.extend([
            f"## {cell(case['caseGroupId'])}", "",
            "| તારીખ | ઘટના અને તે સમયે સ્થિતિ | સ્રોત |",
            "|---|---|---|",
        ])
        for stage in case.get("stages", []):
            sources = ", ".join(f"[{i}]({url})" for i, url in enumerate(stage.get("sources", []), 1))
            lines.append(f"| {cell(stage['date'])} | {cell(stage['summaryGujarati'])} | {sources} |")
        lines.extend([
            "", "| Stock | દિવસ | અગાઉનો close | Close | ફેરફાર (raw) | તે દિવસના option records |",
            "|---|---|---|---|---|---|",
        ])
        notes = []
        for row in case.get("reactionEvidence", []):
            lines.append(
                f"| {cell(row['symbol'])} | {cell(row['date'])} | {number(row.get('prev_close'))} | "
                f"{number(row.get('close'))} | {number(row.get('rawProviderCloseReturnPct'), '%')} | "
                f"{row.get('optionContractRows', 'ડેટા મળ્યો નથી')} |")
            if row.get("historicalEligibility") != "DATED_OPTION_ROWS_PRESENT":
                notes.extend(["", f"**{cell(row['symbol'])}:** તે તારીખનું F&O હોવાનો પુરાવો મળ્યો નથી; માત્ર સમાચારનો સંદર્ભ."])
            if row.get("previousCloseMismatch"):
                notes.extend(["", "**તફાવત:** provider previous close અને અગાઉનો observed close સરખા નથી."])
        lines.extend(notes)
        lines.extend([
            "", "બીજા શક્ય પરિબળો (સ્રોત નોંધ): " + cell(case.get("alternatives", "ડેટા મળ્યો નથી")),
            "", "પછીના ચુકાદા/સમજૂતીની જાણ અગાઉના signalમાં સામેલ નથી. "
            "આરોપ, કંપનીનો જવાબ અને અંતિમ નિર્ણય અલગ છે.", "",
        ])
    lines.extend(["**આગળનું પગલું:** પૂર્ણ calendar અને exact contract સાથે ઘટના પહેલાંના 2/3/5 દિવસના OI/volume પરિણામ જોડવા.", ""])
    return "\n".join(lines)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--input", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    args = parser.parse_args()
    raw = args.input.read_bytes()
    pack = json.loads(raw)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(render(pack), encoding="utf-8")
    args.output.with_suffix(".manifest.json").write_text(json.dumps({
        "input": str(args.input.resolve()), "inputSha256": hashlib.sha256(raw).hexdigest(),
        "cases": len(pack.get("cases", [])),
        "status": "REVIEWED_CASE_CONTEXT_NOT_PREDICTIVE_VALIDATION",
    }, indent=2), encoding="utf-8")


if __name__ == "__main__":
    main()
