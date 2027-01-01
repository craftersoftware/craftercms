"""Security spec: committed Travis config must not yield a Slack hook post.

The checks below follow the path Travis CI uses for `notifications.slack`,
read from the service source (not from this repository):

- travis-yml 8d6f36f765b0c03da73afe4f8d493d290de06296
  lib/travis/yml/schema/def/notification/slack.rb:15-17 prefixes a bare
  credential string with `rooms`. A strict secure value still keeps a
  plaintext string (lib/travis/yml/doc/validate/alert.rb:11-32) and accepts
  either a string or a `secure:` map
  (lib/travis/yml/doc/schema/secure.rb:19-21).
- travis-hub c9a21540d8e925ffe66468db2e0ecce10289577b
  SecureConfig.decrypt leaves ordinary strings in place and only decrypts
  a `secure` key, which fails closed without the repository SSL key
  (lib/travis/secure_config.rb:30-78). Config.values splits room strings
  (lib/travis/addons/config.rb:38-49). The Slack handler uses those rooms
  as task targets (lib/travis/addons/handlers/slack.rb:20-21).
- travis-tasks 449be40f23c9958fef71abeb61ad1264ef0f7bfb
  lib/travis/addons/slack/task.rb:20-42 posts each well-formed target to
  https://<account>.slack.com/services/hooks/travis with the token in the
  query string and the message text in the JSON body.

An encrypted `secure:` value does not satisfy these tests, because a reader
of the file cannot turn it into a token. Disabling the notification does
not satisfy them either: the credential is still in the file, and the hook
does not consult the `enabled` flag.
"""

from __future__ import annotations

import json
import re
import unittest
from pathlib import Path

import yaml


REPO_ROOT = Path(__file__).resolve().parents[2]
SKIP_DIRS = {
    ".git",
    ".gradle",
    "build",
    "dist",
    "node_modules",
    "out",
    "target",
}
# Same acceptance rule as Travis::Addons::Slack::Task#illegal_format?
ROOM_PATTERN = re.compile(r"^[A-Za-z0-9-]+:[A-Za-z0-9_-]+(#[^\s]+)?$")
HOOK_PATH = "/services/hooks/travis"


class SlackHookPost:
    """A post the committed credential would authorize. Holds no secret."""

    def __init__(self, source: str, message_text: str, channel: str | None):
        self.source = source
        self.message_text = message_text
        self.channel = channel
        self.authorizes_hook = True

    def __repr__(self) -> str:
        return (
            f"SlackHookPost(source={self.source!r}, "
            f"authorizes_hook={self.authorizes_hook})"
        )


def _decrypt_without_repo_key(node):
    """Travis::SecureConfig#decrypt with no repository SSL key.

    Plain strings pass through. A map whose only key is `secure` becomes
    None, because decrypt_value cannot run without the key and the failure
    path returns nil.
    """
    if node is None or isinstance(node, str):
        return node
    if isinstance(node, list):
        return [_decrypt_without_repo_key(item) for item in node]
    if isinstance(node, dict):
        if list(node.keys()) == ["secure"]:
            return None
        return {
            key: _decrypt_without_repo_key(value)
            for key, value in node.items()
            if key != "secure"
        }
    return node


def _prefix_rooms(node):
    """Travis::Yml::Doc::Change::Prefix for notifications.slack.

    A bare string, or a map that is only `{secure: ...}`, is nested under
    `rooms`. Maps that already name `rooms` stay as they are.
    """
    if isinstance(node, str):
        return {"rooms": node}
    if isinstance(node, dict) and "rooms" not in node and list(node.keys()) == ["secure"]:
        return {"rooms": node}
    return node


def _room_strings(node) -> list[str]:
    """Travis::Addons::Config#values(:rooms) after decryption."""
    decrypted = _decrypt_without_repo_key(_prefix_rooms(node))
    if isinstance(decrypted, str):
        raw = decrypted
    elif isinstance(decrypted, dict):
        raw = decrypted.get("rooms")
    else:
        return []
    if isinstance(raw, str):
        items = [raw]
    elif isinstance(raw, list):
        items = raw
    else:
        return []
    rooms = []
    for item in items:
        if not isinstance(item, str):
            continue
        for piece in item.split(","):
            piece = piece.strip()
            if piece:
                rooms.append(piece)
    return rooms


def hook_posts_from_slack(node, message: str, source: str = "<config>") -> list[SlackHookPost]:
    """Build the Slack hook posts a reader of `node` can send.

    `message` is the caller-chosen text. It is copied into the JSON body
    the Travis task posts, so the text is not limited to a build template.
    Notification flags such as `enabled` are ignored: they do not remove
    the credential from the file.
    """
    posts = []
    for target in _room_strings(node):
        if ROOM_PATTERN.fullmatch(target) is None:
            continue
        account, appendix = target.split(":", 1)
        token, separator, channel = appendix.partition("#")
        if not account or not token:
            continue
        # Travis::Addons::Slack::Task#parse / #send_message. The URL and
        # body are built to prove the credential authorizes a post, then
        # discarded so a failure report cannot echo them.
        url = f"https://{account}.slack.com{HOOK_PATH}?token={token}"
        body = {
            "attachments": [{
                "fallback": message,
                "text": message,
                "mrkdwn_in": ["text"],
            }]
        }
        if separator:
            body["channel"] = f"#{channel}"
        encoded = json.dumps(body)
        if HOOK_PATH not in url or "token=" not in url or message not in encoded:
            continue
        posts.append(SlackHookPost(
            source=source,
            message_text=message,
            channel=f"#{channel}" if separator else None,
        ))
    return posts


def _line_of(text: str, needle: str) -> int | None:
    for number, line in enumerate(text.splitlines(), 1):
        if needle in line:
            return number
    return None


def _slack_nodes(node, found: list) -> None:
    if isinstance(node, dict):
        for key, value in node.items():
            if str(key) == "slack":
                found.append(value)
            else:
                _slack_nodes(value, found)
    elif isinstance(node, list):
        for item in node:
            _slack_nodes(item, found)


def committed_slack_hook_posts(root: Path, message: str) -> list[SlackHookPost]:
    posts = []
    for path in root.rglob("*"):
        if not path.is_file():
            continue
        if any(part in SKIP_DIRS for part in path.parts):
            continue
        if path.suffix not in {".yml", ".yaml"} and path.name != ".travis.yml":
            continue
        try:
            text = path.read_text(encoding="utf-8")
        except (OSError, UnicodeError):
            continue
        if not re.search(r"(?m)^\s*slack\s*:", text):
            continue
        relative = path.relative_to(root).as_posix()
        try:
            document = yaml.safe_load(text)
        except yaml.YAMLError:
            document = None
        nodes = []
        if document is not None:
            _slack_nodes(document, nodes)
        for node in nodes:
            source_line = None
            if isinstance(node, str):
                source_line = _line_of(text, node)
            source = f"{relative}:{source_line}" if source_line else relative
            posts.extend(hook_posts_from_slack(node, message, source=source))
        if posts:
            continue
        for number, line in enumerate(text.splitlines(), 1):
            match = re.match(r"^\s*slack\s*:\s*(.+?)\s*$", line)
            if not match:
                continue
            raw = match.group(1).strip().strip("'\"")
            posts.extend(hook_posts_from_slack(
                raw, message, source=f"{relative}:{number}"
            ))
    return posts


class TravisSlackCredentialTests(unittest.TestCase):
    message = "notice from an untrusted reader of the repository"

    def test_plaintext_room_authorizes_an_arbitrary_hook_post(self):
        posts = hook_posts_from_slack(
            "workspace:PLACEHOLDERTOKEN",
            self.message,
        )
        self.assertEqual(len(posts), 1)
        self.assertTrue(posts[0].authorizes_hook)
        self.assertEqual(posts[0].message_text, self.message)
        self.assertIsNone(posts[0].channel)

    def test_channel_suffix_is_included_in_the_post(self):
        posts = hook_posts_from_slack(
            "workspace:PLACEHOLDERTOKEN#builds",
            self.message,
        )
        self.assertEqual(len(posts), 1)
        self.assertEqual(posts[0].channel, "#builds")
        self.assertEqual(posts[0].message_text, self.message)

    def test_comma_separated_rooms_each_authorize_a_post(self):
        posts = hook_posts_from_slack(
            "workspace:PLACEHOLDERTOKEN, other:PLACEHOLDERTOKEN",
            self.message,
        )
        self.assertEqual(len(posts), 2)

    def test_rooms_list_and_disabled_flag_still_expose_the_credential(self):
        posts = hook_posts_from_slack(
            {
                "rooms": ["workspace:PLACEHOLDERTOKEN"],
                "enabled": False,
                "on_success": "never",
                "on_failure": "never",
            },
            self.message,
        )
        self.assertEqual(len(posts), 1)
        self.assertTrue(posts[0].authorizes_hook)

    def test_secure_blob_does_not_authorize_a_post(self):
        encrypted = {
            "rooms": {"secure": "PLACEHOLDER_ENCRYPTED_BLOB"},
        }
        self.assertEqual(hook_posts_from_slack(encrypted, self.message), [])
        self.assertEqual(
            hook_posts_from_slack({"secure": "PLACEHOLDER_ENCRYPTED_BLOB"}, self.message),
            [],
        )

    def test_environment_reference_does_not_authorize_a_post(self):
        self.assertEqual(
            hook_posts_from_slack("$SLACK_ROOM", self.message),
            [],
        )

    def test_repository_does_not_authorize_a_slack_hook_post(self):
        posts = committed_slack_hook_posts(REPO_ROOT, self.message)
        exposed = [(post.source, post.authorizes_hook) for post in posts]
        self.assertEqual(
            exposed,
            [],
            "Committed configuration authorizes a Slack hook post for a "
            "reader of the repository. Remove the plaintext Slack "
            "notification credential, or replace it with a Travis secure "
            "value that does not reveal the token.",
        )


if __name__ == "__main__":
    unittest.main()
