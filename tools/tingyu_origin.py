#!/usr/bin/python3
"""Inspect vivo playback and optionally add 听屿 to an existing favorites list."""

from collections import Counter
import hashlib
import json
import os
from pathlib import Path
import re
import shlex
import shutil
import subprocess
import sys


PLAYER = "com.vivo.musicwidgetmix"
APP = "com.wj.tingyu"
ACTION = "com.vivo.musicwidgetmix.support.service"
EDITOR = PLAYER + ".WidgetAppEdit"
UNKNOWN = "未能确认"
FAVORITES = "musicwidget_list_pkg_type_key"
BACKUPS = Path.home() / "Library/Application Support/Tingyu/OriginPlayer"


class CheckError(Exception):
    pass


def find_adb():
    for root in (os.getenv("ANDROID_HOME"), os.getenv("ANDROID_SDK_ROOT"),
                 Path.home() / "Library/Android/sdk"):
        if root:
            path = Path(root) / "platform-tools/adb"
            if path.is_file():
                return str(path)
    return shutil.which("adb")


def run(*args):
    return subprocess.run(args, stdin=subprocess.DEVNULL, capture_output=True,
                          encoding="utf-8", errors="replace", timeout=12)


def version(package_info):
    match = re.search(r"(?m)^\s*versionName=([\w.+-]+)", package_info)
    return match[1] if match and match[1] != "null" else UNKNOWN


def source_list(raw):
    if raw == "null":
        return "未读到单独配置，系统可能使用内置名单"
    try:
        entries = json.loads(raw)
    except ValueError:
        return UNKNOWN
    if not isinstance(entries, list) or not all(
        isinstance(row, dict) and isinstance(row.get("packageName"), str) for row in entries
    ):
        return UNKNOWN
    if any(row["packageName"] == APP for row in entries):
        return "包含听屿"
    return "这份名单中未找到听屿"


def favorite_packages(raw):
    try:
        packages = json.loads(raw)
    except ValueError:
        return None
    if not isinstance(packages, list) or not all(
        isinstance(p, str) and re.fullmatch(r"[A-Za-z0-9_]+(?:\.[A-Za-z0-9_]+)+", p)
        for p in packages
    ):
        return None
    return packages


def only_added_tingyu(original, current):
    # Origin Player can move the selected source to the front on its own.
    return bool(original and APP not in original and current and
                current.count(APP) == 1 and [p for p in current if p != APP] == original)


def playback_state(dump):
    # Bound the search to 听屿. Other media sessions may be playing simultaneously.
    ours = False
    for line in dump.splitlines():
        line = line.strip()
        if line.startswith("package="):
            ours = line == "package=" + APP
        elif ours and line.startswith("state=PlaybackState"):
            match = re.search(r"\bstate=([A-Z_]+)\(", line)
            if match:
                return {"PLAYING": "正在播放", "PAUSED": "已暂停", "BUFFERING": "缓冲中",
                        "NONE": "未开始播放", "STOPPED": "已停止"}.get(match[1], UNKNOWN)
    return UNKNOWN


def open_editor(shell, user):
    # Resolve only the system player's own editor. Opening this page does not edit any list.
    intent = ("--user", user, "-a", EDITOR, "-p", PLAYER)
    result = shell("cmd", "package", "resolve-activity", *intent)
    if not (re.search(r"\benabled=true\s+exported=true\b", result)
            and "name=" + PLAYER + ".activity.WidgetAppEditActivity" in result):
        raise CheckError("当前手机未提供可直接打开的音源管理页，请从原子随身听中查看。")
    status = shell("am", "start", "-W", *intent)
    if not re.search(r"(?m)^Status: ok\s*$", status):
        raise CheckError("未能确认音源管理页已打开，请在手机上查看。")
    return "已请求打开原子随身听音源管理页。请在手机上查看是否列出听屿。"


def diagnose(read, user):
    player_version = version(read("dumpsys", "package", PLAYER))
    print("原子随身听版本　", player_version)
    print("听屿版本　　　　", version(read("dumpsys", "package", APP)))
    services = read("cmd", "package", "query-services", "--brief", "-a", ACTION, "-p", APP)
    declared = any(line.strip().startswith(APP + "/") for line in services.splitlines())
    service = "已声明" if declared else UNKNOWN
    if "No services found" in services:
        service = "未找到，请确认安装了听屿播放控制版"
    print("听屿播放服务　　", service)
    print("听屿媒体会话　　", playback_state(read("dumpsys", "media_session")))
    # On nearby OriginOS builds the favorites and the provider list are distinct.
    # https://gitcode.com/MCfywb/guga-music/blob/main/docs/vivo-protocol.md
    settings = ("settings", "--user", user, "get", "secure")
    discovered = favorite_packages(read(*settings, "custom_insert_music_white_list"))
    support = UNKNOWN if discovered is None else ("已发现听屿" if APP in discovered else "未发现听屿")
    print("原子随身听识别　", support)
    print("系统音源支持名单", source_list(read(*settings, "music_app_white_list")))
    raw = read("settings", "--user", user, "get", "system", FAVORITES)
    favorites = favorite_packages(raw)
    label = "未读到已保存的列表" if raw == "null" else UNKNOWN
    if favorites is not None:
        label = "已包含听屿" if APP in favorites else "未包含听屿"
    print("常用音源列表　　", label)
    source = read(*settings, "MusicWidgetMix_MusicSource")
    status = UNKNOWN
    if source == APP:
        status = "听屿"
    elif re.fullmatch(r"[\w]+(?:\.[\w]+)+", source):
        status = "其他应用"
    print("系统记录的音源　", status)
    connections = read("dumpsys", "activity", "services", APP)
    bound = re.search(r"\bcp:" + re.escape(PLAYER) + r"(?=[:\s}])", connections)
    print("原子随身听连接　", "检测到绑定" if bound else UNKNOWN)
    print("\n系统发现服务后，仍需在听屿播放时检查右上角卡片能否显示歌名和控制播放。")
    return player_version, declared, raw


def manage(shell, serial, user, report, choice):
    player_version, declared, raw = report
    packages = favorite_packages(raw)
    if choice not in ("添加", "还原"):
        return "已取消，手机设置未更改。"
    if packages is None:
        raise CheckError("无法读取有效的常用音源列表。请先在原子随身听中选择一个已有音源，再重试。")
    identity = hashlib.sha256(f"{serial}:{user}".encode()).hexdigest()[:24]
    backup = BACKUPS / (identity + ".json")
    get = ("settings", "--user", user, "get", "system", FAVORITES)

    def check_unchanged():
        if shell("am", "get-current-user") != user or shell(*get) != raw:
            raise CheckError("用户或音源列表已变化，请重新检测。")

    if choice == "添加":
        if APP in packages:
            return "列表已包含听屿，无需重复添加。"
        if player_version != "6.2.7.2" or not declared:
            raise CheckError("未匹配原子随身听 6.2.7.2 或听屿播放服务，已停止。")
        if not packages:
            raise CheckError("系统返回了空列表。请先在原子随身听中保留一个已有音源。")
        target = json.dumps(packages + [APP], separators=(",", ":"))
        check_unchanged()
        BACKUPS.mkdir(mode=0o700, parents=True, exist_ok=True)
        if backup.exists():
            old = backup.read_text(encoding="utf-8")
            if old != raw:
                # OriginOS promotes the last used source. Keep the old backup, but
                # restore to the order seen just before *this* repair.
                if Counter(favorite_packages(old) or []) != Counter(packages):
                    raise CheckError("已有不同的原始备份，已停止以免覆盖。备份保存在 " + str(backup))
                check_unchanged()
                archive = backup.with_suffix("." + hashlib.sha256(old.encode()).hexdigest()[:16] + ".bak")
                if not archive.exists():
                    os.link(backup, archive)
                if archive.read_text(encoding="utf-8") != old:
                    raise CheckError("备份校验未通过，已停止。")
                backup.unlink()
        if not backup.exists():
            with os.fdopen(os.open(backup, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600),
                           "w", encoding="utf-8") as out:
                out.write(raw)
                out.flush()
                os.fsync(out.fileno())
        print("原始音源列表已备份到", backup)
    else:
        if not backup.exists():
            raise CheckError("本机未找到这台手机当前用户的备份。")
        target = backup.read_text(encoding="utf-8")
        original = favorite_packages(target)
        if not only_added_tingyu(original, packages):
            raise CheckError("列表和备份不匹配。为保留其他音源的变化，已停止还原。")

    # Never overwrite a list that changed while the prompt was open.
    check_unchanged()
    shell("settings", "--user", user, "put", "system", FAVORITES, target)
    current = favorite_packages(shell(*get))
    verified = (only_added_tingyu(packages, current) if choice == "添加"
                else current == favorite_packages(target))
    if not verified:
        raise CheckError("未能核实写入结果。请重新检测，原始备份已保留。")
    if choice == "还原":
        backup.unlink()
        return "已还原并核对原始常用音源列表。"
    return "已核对，常用音源列表包含听屿。"


SUPPORT_KEYS = ("music_app_white_list", "resident_music_app_white_list",
                "lock_music_app_white_list", "music_app_color_map_list")


def restore_support(shell, serial, user):
    """Undo only the verified 6.2.7.2 override. Never write a list from another device."""
    identity = hashlib.sha256(f"{serial}:{user}".encode()).hexdigest()[:24]
    backup = BACKUPS / (identity + ".support-v6272.json")
    try:
        before = json.loads(backup.read_text(encoding="utf-8"))
        applied = json.loads(backup.with_suffix(".applied.json").read_text(encoding="utf-8"))
    except (ValueError, OSError) as exc:
        raise CheckError("缺少此设备和用户的音源支持名单备份或校验文件。") from exc
    if (before != dict.fromkeys(SUPPORT_KEYS, "null") or not isinstance(applied, dict)
            or set(applied) != set(SUPPORT_KEYS)
            or not all(isinstance(v, str) and v not in ("", "null") for v in applied.values())
            or source_list(applied[SUPPORT_KEYS[0]]) != "包含听屿"):
        raise CheckError("备份与本次配置不符，已停止还原。")
    if (shell("getprop", "ro.product.model") != "V2419A"
            or version(shell("dumpsys", "package", PLAYER)) != "6.2.7.2"):
        raise CheckError("设备或原子随身听版本已变化，已停止还原。")

    def read(key):
        return shell("settings", "--user", user, "get", "secure", key)

    def verify():
        if (shell("am", "get-current-user") != user
                or any(read(k) not in (before[k], applied[k]) for k in SUPPORT_KEYS)):
            raise CheckError("手机用户或音源支持名单已变化，已停止以保留新设置。")

    verify()
    if all(read(k) == before[k] for k in SUPPORT_KEYS):
        return "系统已使用内置名单。"
    # Allow retry after an interrupted restore. Delete only the exact values from this test.
    shell("am", "force-stop", "--user", user, PLAYER)
    try:
        verify()
        for key in SUPPORT_KEYS:
            if read(key) == applied[key]:
                shell("settings", "--user", user, "delete", "secure", key)
            if read(key) != before[key]:
                raise CheckError("还原未完成。请重新检测，原始备份已保留。")
    finally:
        open_editor(shell, user)
    if any(read(k) != before[k] for k in SUPPORT_KEYS):
        raise CheckError("原子随身听重新加载了配置，请重新检测。")
    return "已还原原子随身听内置支持名单。常用音源可在系统页面单独管理。"


def finish_add(shell, user):
    # The card can still hold its old list until an edit is saved by Origin Player.
    try:
        print(open_editor(shell, user))
    except CheckError:
        print("请从手机系统的原子随身听入口打开音源管理。")
    print("控制中心可能仍在使用旧列表。请在手机上拖动听屿右侧的排序手柄，将听屿移到首位，再返回。")
    print("展开下拉音乐卡片，点左下角图标选择听屿，播放歌曲后验证暂停和继续。")


def main():
    editing = sys.argv[1:] == ["--manage"]
    opening = sys.argv[1:] == ["--open-editor"]
    restoring = sys.argv[1:] == ["--restore-support"]
    if restoring:
        print("听屿 · 还原原子随身听的内置支持名单")
    elif opening:
        print("听屿 · 打开手机上的原子随身听音源管理")
    else:
        print("听屿 · 常用音源管理" if editing else "听屿 · 原子随身听检测（只读）")
    adb = find_adb()
    if not adb:
        return "未找到 Android SDK 平台工具 adb。"
    device = run(adb, "-d", "get-serialno")
    serial = device.stdout.strip()
    if device.returncode or serial in ("", "unknown"):
        if "unauthorized" in device.stderr.lower():
            return "请解锁手机，在手机上确认允许这台 Mac 进行 USB 调试，再重新打开检测工具。"
        return "未找到唯一可用的 USB 手机。请只连接一台手机，用数据线连接并授权 USB 调试后重试。"

    def shell(*command):
        result = run(adb, "-s", serial, "shell", shlex.join(command))
        if result.returncode:
            raise CheckError("手机未能执行操作，请检查授权后重新检测。")
        return result.stdout.strip()

    def read(*command):
        try:
            return shell(*command)
        except CheckError:
            return ""

    if read("getprop", "ro.product.manufacturer").lower() not in ("vivo", "iqoo"):
        return "未识别到 vivo 或 iQOO 手机，已停止检查。"
    user = shell("am", "get-current-user")
    if not user.isdecimal():
        return "无法确定当前手机用户，已停止。"
    if opening:
        print(open_editor(shell, user))
        return None
    if restoring:
        if not sys.stdin.isatty():
            return "请在交互式终端确认还原。"
        print("将恢复这台手机的内置支持名单并重启原子随身听，听屿可能不再显示。")
        if input("输入「还原支持名单」确认，直接回车取消　").strip() == "还原支持名单":
            print(restore_support(shell, serial, user))
        else:
            print("已取消。")
        return None
    report = diagnose(read, user)
    if editing and sys.stdin.isatty():
        print("\n实验功能仅修改常用音源顺序列表，无法保证系统允许接管播放。")
        print("添加会在 Mac 上备份原列表，追加缺失的听屿并打开系统音源管理页。还原仅适用于本工具的备份。")
        choice = input("输入「添加」或「还原」，直接回车取消　").strip()
        print(manage(shell, serial, user, report, choice))
        if choice == "添加" and report[0] == "6.2.7.2" and report[1]:
            finish_add(shell, user)
    return None


if __name__ == "__main__":
    try:
        error = main()
    except CheckError as exc:
        error = str(exc)
    except (OSError, UnicodeError, subprocess.TimeoutExpired):
        error = "通信或备份文件读写异常，请重新检测当前状态。"
    except (EOFError, KeyboardInterrupt):
        sys.exit(1)
    if error:
        print(error)
    if sys.stdin.isatty() and sys.stdout.isatty():
        input("\n按回车结束检测。")
    sys.exit(1 if error else 0)
