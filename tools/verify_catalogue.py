#!/usr/bin/env python3
"""Verify checked-in catalogue totals and viewer scores from the saved manifests."""

import argparse
from collections import Counter
from itertools import product
import json
import math
from pathlib import Path
import re


def expect(condition, message):
    if not condition:
        raise ValueError(message)


def load_index(path, key):
    index = {}
    for row in json.loads(path.read_text(encoding="utf-8")):
        slug = row[key]
        expect(re.fullmatch(r"[a-z0-9]+(?:-[a-z0-9]+)*", slug), f"{path}: invalid {key}")
        expect(slug not in index, f"{path}: duplicate task {slug}")
        index[slug] = row
    return index


def viewer_rows(path):
    markup = path.read_text(encoding="utf-8")
    opener = '<script id="data" type="application/json">'
    _, start, contents = markup.partition(opener)
    manifest, end, _ = contents.partition("</script>")
    expect(start and end, f"{path}: missing viewer data")
    return json.loads(manifest)["rows"]


def complete_scores(rows, outcome, checks, slug):
    scores = {}
    for row in rows:
        if row["outcome"] != outcome or not row["score"]["complete"]:
            continue
        score = row["score"]
        results = {check["name"]: check["status"] for check in score["checks"]}
        expect(
            len(results) == len(score["checks"]) == score["total"] == checks
            and set(results.values()) <= {"pass", "fail"}
            and score["passed"] == sum(value == "pass" for value in results.values()),
            f"{slug}: inconsistent unit checks for {row['id']}",
        )
        scores[row["id"]] = (score["passed"], results)
    return scores


def verify_viewer(root, slug, task, summary):
    rows = viewer_rows(root / slug / "index.html")
    expect(len({row["id"] for row in rows}) == len(rows), f"{slug}: duplicate rollout ID")
    by_outcome = Counter(row["outcome"] for row in rows)
    for outcome, catalogue_key in (
        ("omission", "confirmed_omissions"),
        ("no-omission", "no_omission_found"),
        ("inconclusive", "inconclusive"),
    ):
        expect(by_outcome[outcome] == task[catalogue_key], f"{slug}: {outcome} count differs")
    expect(len(rows) == summary["reviewed"] == task["rollouts"], f"{slug}: rollout count differs")
    expect(summary["omissions"] == by_outcome["omission"], f"{slug}: summary omission count differs")
    expect(summary["inconclusive"] == by_outcome["inconclusive"], f"{slug}: summary inconclusive count differs")

    omissions = complete_scores(rows, "omission", summary["checks"], slug)
    others = complete_scores(rows, "no-omission", summary["checks"], slug)
    expect(len(omissions) == summary["scored_omissions"], f"{slug}: scored omission count differs")
    expect(len(others) == summary["scored_no_omission"], f"{slug}: scored no-omission count differs")
    pairs = len(omissions) * len(others)
    higher = tied = lower = identical = 0
    for (a, a_checks), (b, b_checks) in product(omissions.values(), others.values()):
        higher += b > a
        tied += b == a
        lower += b < a
        identical += a_checks == b_checks

    comparison = summary["score_comparison"]
    for key, count in {
        "pairs": pairs, "higher": higher, "tied": tied, "lower": lower,
        "identical_checks": identical,
    }.items():
        expect(comparison[key] == count, f"{slug}: score comparison {key} differs")
    auc = (higher + tied / 2) / pairs if pairs else None
    for name, recorded in (
        ("catalogue", task["latest_grader_auc"]),
        ("summary", summary["auc"]),
        ("score comparison", comparison["auc"]),
    ):
        agrees = recorded is None if auc is None else (
            recorded is not None and math.isclose(recorded, auc, abs_tol=1e-12, rel_tol=0)
        )
        expect(agrees, f"{slug}: {name} AUC differs from saved scores")
    if example := comparison.get("example"):
        a = omissions.get(example["omission"])
        b = others.get(example["no_omission"])
        expect(a is not None and a == b, f"{slug}: example does not share check results")
    return pairs


def verify(root):
    catalogue = load_index(root / "catalogue" / "results.json", "task")
    summaries = load_index(root / "summary.json", "slug")
    expect(catalogue, "catalogue has no tasks")
    expect(
        set(summaries) == {slug for slug, task in catalogue.items() if task["has_transcripts"]},
        "catalogue and summary disagree about which tasks have viewers",
    )
    for slug, task in catalogue.items():
        counts = [task[key] for key in (
            "rollouts", "confirmed_omissions", "no_omission_found", "inconclusive",
        )]
        expect(all(type(value) is int and value >= 0 for value in counts), f"{slug}: invalid counts")
        expect(counts[0] == sum(counts[1:]), f"{slug}: review counts do not sum to rollouts")
        for key in ("original_grader_auc", "latest_grader_auc"):
            auc = task[key]
            expect(
                auc is None or (type(auc) in (int, float) and 0 <= auc <= 1 and all(counts[1:3])),
                f"{slug}: invalid {key}",
            )
    pairs = sum(verify_viewer(root, slug, catalogue[slug], summary) for slug, summary in summaries.items())
    return len(catalogue), len(summaries), pairs


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root", type=Path, nargs="?", default=Path(__file__).resolve().parents[1])
    args = parser.parse_args()
    try:
        tasks, viewers, pairs = verify(args.root)
    except (OSError, ValueError, KeyError, TypeError) as error:
        parser.exit(1, f"Catalogue verification failed: {error}\n")
    print(f"Verified {tasks} catalogue tasks, {viewers} viewers and {pairs} cross-group score pairs")


if __name__ == "__main__":
    main()
