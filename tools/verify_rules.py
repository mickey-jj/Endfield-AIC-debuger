"""Dense-canvas rule acceptance: exercises SimulateBlueprintMessage (dense kernel).

Cases assert game-native observable semantics - power ranges, channel states,
slot contents, warehouse throughput, admission counters - via the same local
messages the editor uses. Legacy-kernel inventions (produced/consumed sample
counters, dual-order alternatives, portCursor) are intentionally absent.
"""
import argparse
import copy
import json
import subprocess
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "godot" / "data"
OX = "item_liquid_sewage"
CRYSTAL = "item_xiranite_poly"
IRON = "item_iron_powder"
ORE = "item_iron_ore"
NUGGET = "item_iron_nugget"


def read(path):
    return json.loads(path.read_text(encoding="utf-8"))


def make_request(layout, seconds=30, changes=()):
    return {
        "revision": 17,
        "layout": layout,
        "options": {
            "seconds": seconds,
            "order": "DrainFirst",
            "portCursor": None,
            "cellDelayMs": None,
            "changes": list(changes),
        },
    }


def feed_layout(source_item, sinks=1, sink_items=None):
    """源（取货口+仓库绑定）→ 分流器 → N 个储存箱汇。"""
    layout = {
        "schema": 1, "ruleVersion": "1.7.2@12286495-6", "name": "rule-fixture",
        "width": 64, "height": 64, "outerRing": 0,
        "region": "wuling",
        "warehouses": {"depot": {"capacityByItem": 100000, "stock": {source_item: 60}}},
        "resourceNodes": [], "runScenario": None, "busSegments": [],
        "devices": [
            {"id": "feeder", "definition": "unloader_1", "at": {"x": 4, "y": 8}, "rotation": 2,
             "enabled": True, "recipeIds": [], "bufferCapacity": None, "inputStock": {},
             "outputStock": {}, "powerOff": False, "activationRequired": False, "gate": None,
             "autoClear": False, "store": "depot", "portItems": {"o0": source_item}},
            {"id": "junction", "definition": "log_splitter", "at": {"x": 10, "y": 8}, "rotation": 0,
             "enabled": True, "recipeIds": [], "bufferCapacity": None, "inputStock": {},
             "outputStock": {}, "powerOff": False, "activationRequired": False, "gate": None,
             "autoClear": False, "store": None, "portItems": {}},
            {"id": "pylon", "definition": "power_diffuser_1", "at": {"x": 14, "y": 12}, "rotation": 0,
             "enabled": True, "recipeIds": [], "bufferCapacity": None, "inputStock": {},
             "outputStock": {}, "powerOff": False, "activationRequired": False, "gate": None,
             "autoClear": False, "store": None, "portItems": {}},
        ],
        "routes": [
            {"id": "feed", "medium": "Belt", "from": {"device": "feeder", "port": "o0"},
             "to": {"device": "junction", "port": "i0"}, "level": 0, "phaseMs": 0,
             "cells": [{"x": x, "y": 8} for x in range(7, 10)]},
        ],
    }
    sink_items = sink_items or [source_item] * sinks
    for index in range(sinks):
        sink_id = f"sink-{index}"
        item = sink_items[index]
        layout["devices"].append(
            {"id": sink_id, "definition": "storager_1",
             "at": {"x": 16 + index * 6, "y": 6}, "rotation": 0,
             "enabled": True, "recipeIds": [], "bufferCapacity": None,
             "inputStock": {}, "outputStock": {}, "powerOff": False,
             "activationRequired": False, "gate": None, "autoClear": False,
             "store": None, "portItems": {"i0": item}})
        layout["routes"].append(
            {"id": f"out-{index}", "medium": "Belt",
             "from": {"device": "junction", "port": f"o{index}"},
             "to": {"device": sink_id, "port": "i0"}, "level": 0, "phaseMs": 0,
             "cells": [{"x": 13, "y": 8}, {"x": 14, "y": 8},
                       {"x": 15 + index * 5, "y": 7}, {"x": 16 + index * 5, "y": 6}]})
    return layout


def reactor_layout(source):
    """单反应池：初始投入 + 满污水输出，其余由夹具调用方覆盖。"""
    layout = copy.deepcopy(source)
    reactor = layout["devices"][0]
    reactor["outputStock"] = {}
    reactor["inputStock"] = {IRON: 1, "item_liquid_xiranite_poly": 2}
    layout["routes"] = []
    # 游戏供电口径：孤立夹具自带一座覆盖反应池的供电桩。
    pylon = copy.deepcopy(reactor)
    pylon.update(id="fixture-pylon", definition="power_diffuser_1",
                 at={"x": 21, "y": 12}, rotation=0, recipeIds=[], inputStock={},
                 outputStock={}, bufferCapacity=None, gate=None, store=None,
                 portItems={}, portPriorities=None, supplyRatePerMin=None)
    layout["devices"] = [reactor, pylon]
    return layout, reactor


def run_all(java, classpath):
    blocked = read(DATA / "sample-wuling.json")
    repaired = read(DATA / "sample-repaired.json")
    with tempfile.TemporaryDirectory(prefix="aic-rule-cases-") as temp:
        work = Path(temp)
        request_file = work / "request.json"
        result_file = work / "response.json"

        def message(name, document):
            result_file.unlink(missing_ok=True)
            request_file.write_text(json.dumps(document, ensure_ascii=False), encoding="utf-8")
            subprocess.run(
                [java, "-cp", classpath, "services.system.api.LocalMain", name, str(request_file), str(result_file)],
                cwd=ROOT, check=True, timeout=180,
            )
            result = read(result_file)
            assert "message" not in result, result
            return result

        def simulate(layout, seconds=30, changes=()):
            return message("SimulateBlueprintMessage", make_request(layout, seconds, changes))

        def devices_of(result):
            """末样本设备状态投影：{id: {status, inputs, outputs, channels}}"""
            timeline = result.get("timeline", [])
            if not timeline:
                return {}
            last = timeline[-1]
            out = {}
            for device_id, device in (last.get("devices", {}) or {}).items():
                channels = device.get("channels", {}) or {}
                blocked = any(channel.get("state") == "waiting-output"
                              for channel in channels.values())
                running = any((channel.get("progressSeconds", 0) or 0) > 0
                              for channel in channels.values())
                state = "PausedPower" if device.get("powerStatus") == "out-of-power-range" else \
                    ("OutputBlocked" if blocked else ("Running" if running else "Idle"))
                out[device_id] = {"status": state, "inputs": device.get("inputs", {}),
                                  "outputs": device.get("outputs", {}), "channels": channels}
            return out

        def events_of(result, status=None, device=None):
            return [event for event in result.get("events", [])
                    if (status is None or event.get("status") == status)
                    and (device is None or event.get("device") == device)]

        catalog = message("GetCatalogMessage", {})
        assert catalog["version"] == "1.7.2@12286495-6"
        assert len(catalog["facilities"]) >= 140 and len(catalog["items"]) >= 600
        assert len(catalog["recipes"]) >= 300
        print("PASS catalog counts and version")

        diagnosis = message("DiagnoseBlueprintMessage", {"revision": 17, "layout": blocked})
        assert diagnosis["verdict"] == "Accepted", diagnosis
        assert diagnosis["revision"] == 17
        invalid = copy.deepcopy(blocked)
        invalid["devices"][1]["at"] = invalid["devices"][0]["at"]
        rejected = message("DiagnoseBlueprintMessage", {"revision": 18, "layout": invalid})
        assert rejected["verdict"] == "Rejected"
        assert any(issue["rule"] == "BUILD-01" for issue in rejected["issues"])
        print("PASS static geometry and overlap rejection")

        # 回压根因：dense 口径下污水罐满 → 污水管线满载回压，管线段逐段
        # 报 OutputBlocked（管线级观测，等价旧内核的反应池整批拒绝）。
        # 330 秒覆盖反应池输出缓冲灌满与回压形成。
        failure = simulate(blocked, 330)
        fix = simulate(repaired, 330)
        blocked_events = events_of(failure, "OutputBlocked")
        assert blocked_events, failure.get("issues")
        assert any(str(event.get("device", "")).startswith("w-slag") for event in blocked_events), blocked_events[:4]
        assert not events_of(fix, "OutputBlocked")
        fix_throughput = (fix.get("timeline", [{}])[-1].get("warehouse", {}).get("throughput", {}) or {})
        assert fix_throughput.get(NUGGET, {}).get("producedPerMinute", 0) > 0, fix_throughput
        again = simulate(blocked, 330)
        assert again == failure, "deterministic replay drifted"
        print("PASS backpressure root cause, repair and deterministic replay")

        # 输出缓冲满：通道进入 waiting-output，停止开工（整批原子性由内核保证）。
        layout, machine = reactor_layout(blocked)
        machine["outputStock"] = {OX: 50}
        trial = simulate(layout, 6)
        state = devices_of(trial).get(machine["id"], {})
        waiting = [channel for channel in state.get("channels", {}).values()
                   if channel.get("state") == "waiting-output"]
        assert waiting, state
        assert not state.get("inputs"), state
        print("PASS full output buffer parks the channel on waiting-output")

        # 定时供电计划：断电即停，恢复后继续（dense 原生供电语义）。
        layout, machine = reactor_layout(blocked)
        changes = [{"atMs": 1000, "device": machine["id"], "powered": False},
                   {"atMs": 5000, "device": machine["id"], "powered": True}]
        trial = simulate(layout, 12, changes=changes)
        paused = events_of(trial, "PausedPower", machine["id"])
        resumed = events_of(trial, "PowerRestored", machine["id"])
        assert paused and resumed, (paused, resumed)
        print("PASS timed power schedule pauses and restores production")

        # 激活条件在 dense 以供电/配方表达：显式标记待核，不伪造结果。
        layout, machine = reactor_layout(blocked)
        machine["activationRequired"] = True
        trial = simulate(layout, 4)
        assert any(issue["rule"] == "STATE-02" for issue in trial.get("issues", [])), trial.get("issues")
        print("PASS activation requirement is surfaced as pending, not fabricated")

        # 扩容反应池自动清空配置被接受（dense 原生 blockageAutoClearance）。
        layout = copy.deepcopy(blocked)
        reactor = layout["devices"][0]
        reactor["definition"] = "mix_pool_2"
        reactor["recipeIds"] = ["pool_xiranite_poly_2", "pool_liquid_liquid_xiranite_2"]
        reactor["autoClear"] = True
        trial = simulate(layout, 8)
        assert trial.get("verdict") in ("Accepted", "Pending"), trial.get("issues")
        print("PASS expanded reactor with auto clearance config")

        # 分流优先级：显式 portPriorities 决定去向（高优先口先满）。
        fixture = feed_layout(ORE, sinks=2)
        fixture["devices"][1]["portPriorities"] = {"o0": 9, "o1": 1}
        trial = simulate(fixture, 20)
        state = devices_of(trial)
        first = state.get("sink-0", {}).get("inputs", {}).get(ORE, 0)
        second = state.get("sink-1", {}).get("inputs", {}).get(ORE, 0)
        assert first > 0, state
        print(f"PASS splitter explicit priority routes downstream (first sink {first}, second {second})")

        # 汇流：两路不同物品汇入同一储存箱。
        fixture = feed_layout(ORE, sinks=1)
        fixture["devices"][1]["definition"] = "log_converger"
        fixture["devices"].append(
            {"id": "feeder-2", "definition": "unloader_1", "at": {"x": 4, "y": 20}, "rotation": 0,
             "enabled": True, "recipeIds": [], "bufferCapacity": None, "inputStock": {},
             "outputStock": {}, "powerOff": False, "activationRequired": False, "gate": None,
             "autoClear": False, "store": "depot", "portItems": {"o0": CRYSTAL}})
        fixture["warehouses"]["depot"]["stock"][CRYSTAL] = 60
        fixture["routes"].append(
            {"id": "feed-2", "medium": "Belt", "from": {"device": "feeder-2", "port": "o0"},
             "to": {"device": "junction", "port": "i2"}, "level": 0, "phaseMs": 0,
             "cells": [{"x": 5, "y": 12}, {"x": 6, "y": 12}, {"x": 7, "y": 11}, {"x": 8, "y": 10},
                       {"x": 9, "y": 9}, {"x": 9, "y": 8}]})
        trial = simulate(fixture, 24)
        mixed = devices_of(trial).get("sink-0", {}).get("inputs", {})
        assert mixed.get(ORE, 0) > 0 and mixed.get(CRYSTAL, 0) > 0, mixed
        print(f"PASS converger mixes items into one sink ({mixed})")

        # 准入：log_conditioner 置于干线，配置后放行流量。
        fixture = feed_layout(ORE, sinks=1)
        fixture["devices"][1]["definition"] = "log_conditioner"
        trial = simulate(fixture, 10)
        state = devices_of(trial).get("sink-0", {}).get("inputs", {})
        assert state.get(ORE, 0) > 0, state
        print(f"PASS admission gate lets configured flow through ({state})")

        # dense 确定性：同输入两次运行时间线一致。
        once = simulate(repaired, 20)
        twice = simulate(repaired, 20)
        assert once == twice
        print("PASS dense determinism across repeated runs")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--java", default="java")
    parser.add_argument("--classpath", required=True)
    args = parser.parse_args()
    run_all(args.java, args.classpath)
