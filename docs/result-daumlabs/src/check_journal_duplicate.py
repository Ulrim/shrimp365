"""엣지 저널이 같은 판단 시각을 주기마다 다시 적는지 **실행으로** 확인한다.

왜 이 확인이 있나
-----------------
결과보고서 6장이 "엣지 저널(Journal.monthly_report)은 같은 시각의 판단을 5분 주기마다
한 번씩 센다"고 적는다. 설계서(docs/plans/ofdf-m5-m7.md 전제 6)는 이것을 코드 읽기로
짚고 "실행으로 확인 필요"라고 남겼다. 읽은 것을 사실처럼 쓸 수 없어서 돌려 본다.

하는 일: openfield/tests/test_cli.py 의 자료·모델 만들기(field_dir, models)를 그대로
빌려, **같은 현장 자료로** ``ofdf.cli once`` 를 두 번 돈다(5분 뒤 주기에 새 정시 자료가
아직 없는 상황). 그리고 저널 줄 수·판단 시각·월간 집계를 찍는다.

이것은 **고치는 시험이 아니다.** 지금 동작을 기록할 뿐이고, 어느 단위로 셀지는
결정 대기 사항이다(보고서 8장). 그래서 결과가 어느 쪽이든 종료 코드는 0 이다.

실행 (저장소 뿌리에서):

    cd openfield && python -m pytest -q -s -p no:cacheprovider ../docs/result-daumlabs/src/check_journal_duplicate.py
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "openfield" / "tests"))

from test_cli import field_dir, models  # noqa: E402,F401  (pytest fixture 를 빌린다)

from ofdf import cli  # noqa: E402
from ofdf.action.journal import Journal  # noqa: E402


def test_same_hour_is_journaled_every_cycle(field_dir, models, tmp_path, capsys):  # noqa: F811
    # 저널을 현장 자료 폴더(tmp_path)에 두면 둘째 실행이 저널을 수집 파일로 읽으려다 멈춘다.
    out = tmp_path / "out"
    out.mkdir()
    journal = out / "journal.jsonl"
    args = ["once", "--field", str(field_dir), "--models", str(models),
            "--journal", str(journal), "--dashboard", ""]
    assert cli.main(args) == 0
    assert cli.main(args) == 0          # 다음 주기 — 현장 자료는 그대로

    records = [json.loads(line) for line in journal.read_text(encoding="utf-8").splitlines()]
    stamps = [r["timestamp"] for r in records]
    year, month = int(stamps[0][:4]), int(stamps[0][5:7])
    report = Journal(journal).monthly_report(year, month)

    with capsys.disabled():
        print()
        print(f"once 실행 횟수            : 2 (같은 현장 자료)")
        print(f"저널 줄 수                : {len(records)}")
        print(f"판단 시각(timestamp)      : {stamps}")
        print(f"서로 다른 판단 시각 수    : {len(set(stamps))}")
        print(f"monthly_report 판단 건수  : {report['판단 건수']}")
        print(f"monthly_report 유효 제어명령: {report['유효 제어명령']}"
              f"  (한 줄의 실행 조치 수 {len(records[0].get('executed', []))})")
        same = len(set(stamps)) == 1 and len(records) == 2
        print("판정: " + ("같은 판단 시각이 주기마다 한 줄씩 쌓이고, 월간 집계는 줄 수대로 센다."
                         if same and report["판단 건수"] == 2 else
                         "이 실행에서는 중복 계수가 재현되지 않았다 — 보고서 6장을 고칠 것."))
