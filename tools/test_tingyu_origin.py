import hashlib
import io
import json
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest.mock import patch

import tingyu_origin as origin


class OriginTest(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.backups = Path(directory.name)
        paths = patch.object(origin, "BACKUPS", self.backups)
        paths.start()
        self.addCleanup(paths.stop)
        self.raw = '["com.example.one", "com.example.two"]'
        self.writes = 0

    def shell(self, *args):
        if args == ("am", "get-current-user"):
            return "0"
        if args == ("settings", "--user", "0", "get", "system", origin.FAVORITES):
            return self.raw
        self.assertEqual(args[:-1], ("settings", "--user", "0", "put", "system", origin.FAVORITES))
        self.assertTrue(list(self.backups.glob("*.json")))
        self.writes += 1
        self.raw = args[-1]
        return ""

    def change(self, action, serial="device-one", report=None):
        with redirect_stdout(io.StringIO()):
            return origin.manage(self.shell, serial, "0", report or ("6.2.7.2", True, self.raw), action)

    def test_append_once_and_restore_exact_string(self):
        before = self.raw
        self.change("添加")
        self.change("添加")
        self.assertEqual(json.loads(self.raw), json.loads(before) + [origin.APP])
        self.assertEqual(self.writes, 1)
        self.change("还原")
        self.assertEqual(self.raw, before)
        self.assertEqual(self.writes, 2)

    def test_skip_cancel_unknown_version_or_missing_service(self):
        self.change("")
        for report in [("6.2.0.3", True, self.raw), ("6.2.7.2", False, self.raw)]:
            with self.assertRaises(origin.CheckError):
                self.change("添加", report=report)
        self.assertEqual(self.writes, 0)

    def test_vivo_moves_selected_source_to_front(self):
        before = self.raw
        self.change("添加")
        self.raw = json.dumps([origin.APP] + json.loads(before))
        self.change("还原")
        self.assertEqual(self.raw, before)

    def test_repair_after_vivo_drops_tingyu_and_reorders_uses_latest_order(self):
        before = self.raw
        self.change("添加")
        reordered = json.dumps(json.loads(before)[::-1])
        self.raw = reordered
        self.change("添加")
        self.assertEqual(json.loads(self.raw), json.loads(reordered) + [origin.APP])
        self.assertEqual(next(self.backups.glob("*.bak")).read_text(), before)
        self.assertEqual(next(self.backups.glob("*.json")).read_text(), reordered)
        self.change("还原")
        self.assertEqual(self.raw, reordered)
        self.assertEqual(next(self.backups.glob("*.bak")).read_text(), before)

    def test_changed_membership_or_bad_backup_blocks_repair(self):
        before = self.raw
        self.change("添加")
        backup = next(self.backups.glob("*.json"))
        for raw in ('["com.example.one","com.example.other"]',
                    '["com.example.one","com.example.one","com.example.two"]'):
            self.raw = raw
            with self.assertRaises(origin.CheckError):
                self.change("添加")
            self.assertEqual(backup.read_text(), before)
        backup.write_text("not json")
        self.raw = before
        with self.assertRaises(origin.CheckError):
            self.change("添加")
        self.assertEqual(self.writes, 1)

    def test_reordered_or_duplicate_sources_are_not_overwritten(self):
        before = json.loads(self.raw)
        self.change("添加")
        for latest in ([origin.APP] + before[::-1], before + [origin.APP, origin.APP]):
            self.raw = json.dumps(latest)
            with self.assertRaises(origin.CheckError):
                self.change("还原")
        self.assertEqual(self.writes, 1)

    def test_missing_empty_unreadable_and_wrong_format(self):
        for self.raw in ("", "null", "[]", "Permission denied", '[{"packageName":"com.example"}]', '["x;y"]'):
            with self.subTest(raw=self.raw), self.assertRaises(origin.CheckError):
                self.change("添加")
        self.assertEqual(self.writes, 0)

    def test_backup_cannot_replace_another_devices_or_changed_list(self):
        self.change("添加")
        with self.assertRaises(origin.CheckError):
            self.change("还原", serial="device-two")
        self.raw = json.dumps(json.loads(self.raw) + ["com.example.new"])
        with self.assertRaises(origin.CheckError):
            self.change("还原")
        self.assertEqual(self.writes, 1)

    def test_changed_while_prompt_open(self):
        with self.assertRaises(origin.CheckError):
            self.change("添加", report=("6.2.7.2", True, '["com.example.old"]'))
        self.assertFalse(list(self.backups.iterdir()))
        self.assertEqual(self.writes, 0)

    def test_failed_write_leaves_recovery_copy(self):
        with redirect_stdout(io.StringIO()), self.assertRaises(origin.CheckError):
            origin.manage(lambda *args: "0" if args[0] == "am" else self.raw,
                          "device-one", "0", ("6.2.7.2", True, self.raw), "添加")
        self.assertEqual(next(self.backups.iterdir()).read_text(), self.raw)

    def test_diagnostic_distinguishes_lists_and_other_players(self):
        def read(*args):
            self.assertNotIn("put", args)
            return {
                "media_session": "package=com.wj.tingyu\nstate=PlaybackState {state=PAUSED(2)\n"
                                 "package=com.example.other\nstate=PlaybackState {state=PLAYING(3)",
                "custom_insert_music_white_list": '["com.wj.tingyu"]',
                "music_app_white_list": "null",
                origin.FAVORITES: self.raw,
                "MusicWidgetMix_MusicSource": "com.example.other",
            }.get(args[-1], "")
        output = io.StringIO()
        with redirect_stdout(output):
            origin.diagnose(read, "0")
        result = output.getvalue()
        self.assertIn("已暂停", result)
        self.assertRegex(result, r"常用音源列表\s+未包含听屿")
        self.assertRegex(result, r"原子随身听识别\s+已发现听屿")
        self.assertRegex(result, r"系统音源支持名单\s+未读到")
        self.assertIn("其他应用", result)
        self.assertNotIn("com.example", result)

    def test_restore_only_the_verified_device_support_override(self):
        identity = hashlib.sha256(b"device-one:0").hexdigest()[:24]
        backup = self.backups / (identity + ".support-v6272.json")
        previous = dict.fromkeys(origin.SUPPORT_KEYS, "null")
        settings = dict.fromkeys(origin.SUPPORT_KEYS, "[]")
        settings["music_app_white_list"] = json.dumps([{"packageName": origin.APP}])
        settings["music_app_color_map_list"] = "{}"
        backup.write_text(json.dumps(previous))
        backup.with_suffix(".applied.json").write_text(json.dumps(settings))
        deletions = []

        def shell(*args):
            if args[0] == "getprop":
                return "V2419A"
            if args[0] == "dumpsys":
                return "versionName=6.2.7.2"
            if args[0] == "am":
                return "0"
            self.assertEqual(args[:3], ("settings", "--user", "0"))
            self.assertEqual(args[4], "secure")
            if args[3] == "delete":
                deletions.append(args[5])
                settings[args[5]] = "null"
                return ""
            self.assertEqual(args[3], "get")
            return settings[args[5]]

        with patch.object(origin, "open_editor"):
            with self.assertRaises(origin.CheckError):
                origin.restore_support(shell, "another-device", "0")
            settings["music_app_color_map_list"] = '{"changed":true}'
            with self.assertRaises(origin.CheckError):
                origin.restore_support(shell, "device-one", "0")
            self.assertFalse(deletions)
            settings["music_app_color_map_list"] = "{}"
            origin.restore_support(shell, "device-one", "0")
            origin.restore_support(shell, "device-one", "0")
        self.assertEqual(deletions, list(origin.SUPPORT_KEYS))
        self.assertEqual(settings, previous)
        self.assertTrue(backup.is_file())

    def test_editor_only_targets_vivo(self):
        calls = []

        def shell(*args):
            calls.append(args)
            if args[0] == "cmd":
                return "name=com.vivo.musicwidgetmix.activity.WidgetAppEditActivity\n  enabled=true exported=true directBootAware=false"
            return "Status: ok\nLaunchState: COLD"

        origin.open_editor(shell, "0")
        self.assertEqual(len(calls), 2)
        self.assertEqual(calls[1], ("am", "start", "-W", "--user", "0", "-a", origin.EDITOR, "-p", origin.PLAYER))

    def test_non_exported_or_unavailable_editor_is_not_launched(self):
        for result in ("No activity found",
                       "name=com.vivo.musicwidgetmix.activity.WidgetAppEditActivity\n  enabled=true exported=false"):
            def shell(*args):
                self.assertEqual(args[0], "cmd")
                return result
            with self.assertRaises(origin.CheckError):
                origin.open_editor(shell, "0")

    def test_after_add_explains_how_to_update_the_card_if_editor_unavailable(self):
        output = io.StringIO()
        with redirect_stdout(output):
            origin.finish_add(lambda *args: "No activity found", "0")
        self.assertIn("原子随身听", output.getvalue())
        self.assertIn("排序手柄", output.getvalue())
        self.assertIn("左下角", output.getvalue())


if __name__ == "__main__":
    unittest.main()
