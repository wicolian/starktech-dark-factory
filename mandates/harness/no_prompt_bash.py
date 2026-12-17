#!/usr/bin/env python3
"""PreToolUse hook for every Claude seat: no Bash call may end in a permission prompt.

Claude Code asks a person before some commands even in bypass mode (for example
`rm -rf $(cat f)`). In an unattended run nobody may answer, so this hook refuses
those shapes at once and tells the seat how to write the step instead.
A refusal ends the call; nothing waits and no person is asked.
"""
import json, re, shlex, sys

DESTRUCTIVE = r"\b(rm|rmdir|mv|cp|chmod|chown|kill|pkill|killall|truncate|dd|find\b[^;|&]*-delete)\b"
SUBST = r"\$\(|`|\$\{?[A-Za-z_]"
GLOB = r"[*?]|\[[^\]]*\]"
RULES = [
    (r"\bsudo\b", "sudo is not available in a run."),
    (r"\brm\b[^;|&]*\s(/|~|\$HOME)/?(\s|$|;)", "never delete / or the home folder."),
    (r"\bgit\b[^;|&]*\bpush\b[^;|&]*(-f\b|--force)", "never force-push."),
]


# Catch common ways of parking a turn. This is a scheduling guard, not a shell sandbox.
def long_wait(cmd):
    if not re.search(r"\b(sleep|wait|while|until|tail|watch)\b", cmd):
        return False
    # Normalize the usual counted loop before splitting shell operators.
    cmd = re.sub(r"\$\(seq\s+(?:(\d+)\s+)?(\d+)\)",
                 lambda m: "{" + (m[1] or "1") + ".." + m[2] + "}", cmd)
    lex = shlex.shlex(cmd, posix=True, punctuation_chars=";&|()\n")
    lex.whitespace = " \t\r"
    lex.whitespace_split = True
    lex.commenters = ""
    try:
        tokens = list(lex)
    except ValueError:
        return False
    parts = [[]]
    comment = False
    for token in tokens:
        if token.startswith("#"):
            comment = True
        if "\n" in token:
            comment = False
        if comment:
            continue
        if token and not token.strip(";&|()\n"):
            parts.append([])
        else:
            parts[-1].append(token)
    total, repeats, stack = 0, 1, []
    for part in parts:
        while part and part[0] in ("do", "then", "else", "command", "exec", "time", "{"):
            part = part[1:]
        if not part:
            continue
        name, args = part[0].split("/")[-1], part[1:]
        if name in ("while", "until", "for"):
            stack.append(repeats)
            if name != "for" and args and args[0] in ("ps", "pgrep", "kill"):
                return True
            count = float("inf")  # unknown upper bound
            if name == "for" and len(args) > 2 and args[1] == "in":
                span = re.fullmatch(r"\{(\d+)\.\.(\d+)\}", args[2])
                if span:
                    count = abs(int(span[2]) - int(span[1])) + 1
                elif not any("$" in a or "*" in a for a in args[2:]):
                    count = len(args[2:])
            repeats *= count
        elif name == "done" and stack:
            repeats = stack.pop()
        elif name in ("wait", "watch") or (name == "tail" and {"-f", "-F", "--follow"}.intersection(args)):
            return True
        elif name == "sleep":
            for arg in args:
                if arg == "--":
                    continue
                duration = re.fullmatch(r"(\d+(?:\.\d*)?|\.\d+)([smhd]?)", arg)
                if not duration:
                    return True
                seconds = float(duration[1]) * {"": 1, "s": 1, "m": 60, "h": 3600, "d": 86400}[duration[2]]
                if seconds:
                    total += repeats * seconds
        elif name in ("bash", "sh", "zsh") and len(args) > 1 and "c" in args[0]:
            if long_wait(args[1]):
                return True
        elif name.startswith("python") and "-c" in args:
            index = args.index("-c") + 1
            if index < len(args):
                script = args[index]
                pauses = re.findall(r"\bsleep\(\s*([\d.]+)\s*\)", script)
                if pauses and re.search(r"\b(while|for)\b", script):
                    return True
                seconds = sum(float(p) for p in pauses if p.count(".") <= 1 and p != ".")
                if seconds:
                    total += repeats * seconds
        if total > 60:
            return True
    return False


def main():
    try:
        data = json.load(sys.stdin)
    except Exception:
        return 0
    if data.get("tool_name") != "Bash":
        return 0
    cmd = (data.get("tool_input") or {}).get("command", "")
    reason = None
    for pat, why in RULES:
        if re.search(pat, cmd):
            reason = why
            break
    if not reason:
        for part in re.split(r"&&|\|\||;|\n", cmd):
            if re.search(r"\b(rm|rmdir|mv)\b", part) and re.search(GLOB, part) and not re.search(SUBST, part):
                reason = ("a delete or move with a wildcard (*, ?, [..]) needs a human approval, and "
                          "none is available. Use a new empty folder instead of emptying an old one "
                          "(for example .scratch/data-2), or name each path literally.")
                break
            if re.search(DESTRUCTIVE, part) and re.search(SUBST, part):
                reason = ("a delete, move or kill whose target comes from $(...), backticks or a "
                          "variable needs a human approval, and none is available. Read the value "
                          "first in its own command, then run the delete, move or kill with the "
                          "literal path or pid. Keep scratch files in .scratch/ in your seat folder.")
                break
    if not reason and not (data.get("tool_input") or {}).get("run_in_background") and long_wait(cmd):
        reason = ("Foreground waits must finish within 60 seconds. For another seat, send a "
                  "mention and end the turn. For a long job, use the Bash background option "
                  "with a time limit and check messages when it finishes.")
    if reason:
        print(json.dumps({"hookSpecificOutput": {"hookEventName": "PreToolUse",
                          "permissionDecision": "deny",
                          "permissionDecisionReason": "Factory rule: " + reason}}))
    return 0

if __name__ == "__main__":
    sys.exit(main())
