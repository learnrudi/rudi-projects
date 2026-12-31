"""Count independently adjudicated outcomes, once each. Reads sanitized JSON from stdin."""
from collections import Counter, defaultdict
from datetime import date, timedelta
import json
import sys


def score(data):
    totals, participants, keys = Counter(), defaultdict(set), set()
    ambiguous = queued = wrong_task = wrong_plan = 0
    if type(data["criticalScenariosChecked"]) is not bool or not isinstance(data["unchecked"], list):
        raise ValueError("Review coverage and critical checks")
    for item in data["outcomes"]:
        key = item["outcomeId"]
        result = item["result"]
        if (type(item["ambiguous"]) is not bool or not isinstance(item["agents"], list) or
                not item["agents"] or not all(isinstance(v, str) and v.strip() for v in item["agents"])):
            raise ValueError("Review attribution")
        if not isinstance(key, str) or not key.strip() or key in keys or result not in ("filed", "private", "pending", "misfiled", "missing"):
            raise ValueError("Review duplicate or unclassified outcomes")
        keys.add(key)
        if result in ("filed","misfiled"):
            task_error = item.get("expectedTask") != item.get("actualTask")
            plan_error = item.get("expectedInitiative") != item.get("actualInitiative")
            wrong_task += int(task_error)
            wrong_plan += int(plan_error)
            if task_error or plan_error:
                result = "misfiled"
        totals[result] += 1
        for agent in item["agents"]:
            participants[agent].add(key)
        if item["ambiguous"]:
            ambiguous += 1
            queued += result == "private"
    quality = {key: data[key] for key in ("duplicateEvents", "duplicateTasks", "unsupportedDone", "privacyFailures")}
    if any(type(n) is not int or n < 0 for n in quality.values()):
        raise ValueError("Review incident totals")
    checked = len(keys)
    covered = totals["filed"] + queued
    complete = bool(checked and data["criticalScenariosChecked"] and not data["unchecked"])
    risk = any(quality.values()) or totals["misfiled"] or ambiguous > queued
    decision = "stop and investigate" if risk else "repeat"
    if not risk and complete and covered * 100 >= checked * 95:
        decision = "eligible for owner review"
    return dict(covered=covered, checked=checked, percent=round(100*covered/checked, 2) if checked else None,
                ambiguous=ambiguous, privatelyQueued=queued, wrongTask=wrong_task, wrongInitiative=wrong_plan,
                results=dict(totals), quality=quality,
                participation={key: len(items) for key, items in participants.items()},
                unchecked=data["unchecked"], recommendation=decision)


def compare(data):
    """Compare independently reviewed seven-day windows. Never read a provider or a chat."""
    def window(period):
        start = date.fromisoformat(period["start"])
        expected = [(start + timedelta(days=i)).isoformat() for i in range(7)]
        if period["daysReviewed"] != expected:
            raise ValueError("Review seven consecutive local dates, including days with zero outcomes")
        for item in period["outcomes"]:
            if item["day"] not in expected:
                raise ValueError("Outcome is outside the review window")
            if item["result"] in ("filed", "misfiled"):
                for name in ("expectedTask","actualTask","expectedInitiative","actualInitiative"):
                    value = item[name]
                    if name.endswith("Task") and value is None:
                        continue
                    if not isinstance(value, str) or not value.strip():
                        raise ValueError("Use reviewed opaque references or null for no task")
        return start, score(period)

    before, baseline = window(data["baseline"])
    after, pilot = window(data["pilot"])
    if after < before + timedelta(days=7):
        raise ValueError("Do not overlap the baseline and pilot")
    delta = None
    if baseline["checked"] and pilot["checked"] and not baseline["unchecked"] and not pilot["unchecked"]:
        delta = round(100*(pilot["covered"]/pilot["checked"] - baseline["covered"]/baseline["checked"]), 2)
    # Historical measurements cannot authorize an expansion.
    baseline.pop("recommendation")
    return dict(baseline=baseline, pilot=pilot, changePercentagePoints=delta, timeZone="America/New_York")


if __name__ == "__main__":
    raw = json.load(sys.stdin)
    print(json.dumps(compare(raw) if "baseline" in raw or "pilot" in raw else score(raw)))
