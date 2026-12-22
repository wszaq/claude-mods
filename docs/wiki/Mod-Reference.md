# Mod reference

## Look

Bands draw as cards with this chat's pixel critter, from Nate Herk's `critter.mjs` (MIT, see `NOTICE`).
The critter's color is the chat's color from Cache Keeper (`~/.claude/mods-data/chat-colors/<session id>.json`).
A chat without that file, such as a Desktop chat, gets the color that its id hashes to, as in Nate's mods.
On Desktop and on a terminal at least 120 columns wide, the cards share one row with Nate's cards.
Panes use bordered cards with status marks: ✓ done, ● active or warning, ○ idle, ✗ failed.

A Desktop chat starts like a `-p` run (`isInteractive` is false). The mods start their background work when the Desktop app connects (`session.attach`). A plain `-p` run stays quiet.

## Personal workflow

`session-goal`, `peer-radar`, `session-panel` and `verify-gate` carry a personal workflow by design.
They reflect the author's own tools and conventions. For example, the done-template of `session-goal` names the `/session-handoff` skill, and `peer-radar` reads `~/.claude/hooks/session-register.py`.
Treat them as a working example. Change the text and checks in the source to match your own workflow. The mods have no plugin options for this.

## close-gate

| Command | Result |
| --- | --- |
| `/closeok` | Show the cached facts as text |
| `/closeok tips` | Open the pane with tips and facts |
| `/closeok dismiss` | Dismiss the current band items |

The `mcp__close-gate__running_state` tool returns the same facts as `/closeok`.
The collector reads Git status, extra worktrees, listening ports, and optional session records every 60 seconds.
The port list is machine-wide and includes at most five recognized development processes.
The band appears when one of its counts is nonzero. The tips button uses `c`. Dismiss uses `x`.
Dismiss hides each kind of fact that the band shows now (changed, unpushed, behind, worktrees, each port, open items) for this session.
A dismissed kind stays hidden when its count changes. It shows again when it clears and comes back. A new kind shows the band again.
Dismiss changes only the band and the footer. The tool, `/closeok`, and close prompts still get all facts.
The pane has two cards: Tips and Close facts. Each card opens or closes with its title, and keeps that state across sessions.

If present, claim files use `~/.claude/session-claims/<session-id>.json` and the matching Markdown file.
The mod counts every `- [ ] ` line in that Markdown file.
Close-related English prompts can receive a facts block of at most 1,200 characters.
The `session-handoff` skill, plain or from `aurora-core-kit`, receives a hint to call the facts tool.
There are no user options.

## waste-alarm

| Command | Result |
| --- | --- |
| `/waste` | Open tips and the ten most repeated commands today |
| `/waste ignore <prefix>` | Add a persistent command prefix to the ignore list |
| `/waste dismiss` | Dismiss the current tips |

| Option | Default | Meaning |
| --- | --- | --- |
| `threshold` | `10` | Daily count that triggers one toast per command |
| `tokenDashboard` | Empty | Path to a Token Dashboard clone |

The mod normalizes the first segment of a Bash command.
It ignores common inspection commands such as `git status`, `ls`, and `cat`.
Counts use the local calendar day. Interactive startup removes count keys older than seven days.
Headless sessions can count commands, but they do not scan, show toasts, or remove old keys.

Token Dashboard tips are optional. Configure its clone path for a portable setup.

Legacy detection also checks `_WAJBKODING/repos/token-dashboard` and `Work/_WAJBKODING/repos/token-dashboard` under your home folder.
The mod runs `cli.py scan` and `cli.py tips` with a separate database:
`~/.claude/mods-data/waste-alarm/token-dashboard.db`.

It checks tips after 30 seconds and every two hours. A shared timestamp limits scans to once per 100 minutes.
Dismissed tip titles remain dismissed when their numeric counts change.
The tips button uses `w`. Dismiss uses `d`.
The pane has two cards: Tips and Today's repeated commands.
Each card opens or closes with its title, and keeps that state across sessions.

## verify-gate

| Command | Result |
| --- | --- |
| `/verify-gate` | Schedule a repository check |
| `/verify-gate log` | Show the last 60 output lines |
| `/verify-gate off` | Disable checks and cancel active checks |
| `/verify-gate on` | Enable checks |
| `/verify-gate trust` | Trust the current Git repository to run its check automatically |

A repository must be trusted before its check runs on its own after an edit.
Run `/verify-gate trust` in the repository to trust it. The mod stores the Git root and a SHA-256 hash of `.claude/verify.json` in the plugin store.
Trust ends when `.claude/verify.json` changes, or when you add or remove it. Run `/verify-gate trust` again to renew it.
This rule covers every check, also the `npm test` and `pytest` fallbacks. A repository that is not trusted shows `untrusted: /verify-gate trust` in the band and runs nothing.
A manual `/verify-gate` runs the check in any repository. The `package.json` and `pytest` configuration are not part of the hash.

The mod records successful Edit, Write, and NotebookEdit paths.
After a top-level interactive turn, it groups those paths by Git repository.
It chooses one check per repository in this order:

1. `.claude/verify.json` with a nonempty string array named `command`.
2. An edited Python test, or a neighboring `test_<filename>.py` file.
3. `npm test --silent` if `package.json` defines a useful test script.
4. `python3 -m pytest -q -x` if pytest configuration exists.

Explicit configuration supports `match` globs and `timeoutSec`.
The default timeout is 120 seconds. The maximum is 600 seconds.
An invalid explicit configuration supplies no check and prevents automatic fallback.
The command runs without a shell. Configure `sh -c` explicitly only if your project needs it.

A new check cancels an older check for the same repository.

A failed check shows a band with log (`l`) and rerun (`r`) buttons.
On supported engines, a distinct failure appends one user note with the last 15 output lines.
The log buffer retains at most 65,536 characters.
If the optional plain-language checker exists, Markdown files also get advisory flags. The mod looks in the `aurora-core-kit` clone first, then in `~/.claude/skills`.
These flags do not fail the repository check. There are no user options.

## peer-radar

| Command | Result |
| --- | --- |
| `/radar` | Open the board with a Refresh button |
| `/relay <short-id> <text>` | Send a registry announcement to a cached local or peer session |

| Option | Default | Meaning |
| --- | --- | --- |
| `peerHost` | Empty | SSH host or alias; empty and `off` disable SSH |
| `repos` | Empty | Comma-separated repository paths to inspect |

Session boards and relay need an external `~/.claude/hooks/session-register.py` on each selected machine.
This repository does not install that script. Without it, the board shows an error.
The parser expects columns named STATE, ID, KIND, WORKSPACE, AGE, MAIL, NAME, and CLAIM.

Collection starts after five seconds and repeats every two minutes.
SSH uses batch mode and a five-second connection timeout.
Configured repositories can receive `git fetch -q`, at most once per ten minutes across sessions.
The mod reads upstream counts and uncommitted paths. It does not commit or merge.
The mod omits repositories without an upstream.
The board has cards for this machine, the peer, Sync, and Vault when the vault row is present.
Each card opens or closes with its title, and keeps that state across sessions.
In Sync, ✓ marks a clean repository and a yellow ● marks one that is ahead, behind, or dirty.

An optional vault row reads the Linux user service `sh-vault-stable-sync` and its recent journal.
On macOS, this row uses the configured SSH peer. The service is not included here.
Relay is a real message operation through the external registry. Use it only for a message you intend to send.

## deliverable-dock

| Command | Result |
| --- | --- |
| `/ship` | Copy the most recent recorded file to Downloads and open it |
| `/ship <number>` | Copy the selected numbered file and open it |
| `/ship list` | Open the file list |

The `extensions` option defaults to:
`.pdf,.pptx,.docx,.xlsx,.html,.png,.jpg,.mp4,.mov,.zip`.
Use a comma-separated list to select other file types.
Successful Write calls can record a file. Successful Bash calls can record matching command tokens.
A command can name the file as a word, in an option (`--out=report.pdf`) or in a redirect (`>report.html`).
For Bash, the file must exist and have a modification time within the last two minutes.

The list retains the latest 30 paths in the current session.
It does not scan the repository for older files.

Ship creates Downloads if necessary. If the destination exists, Ship uses a numbered suffix.
Open uses `open` on macOS or `xdg-open` on Linux.

The pane also offers Reveal and Copy path.
The band offers ship (`s`), open (`o`), and dismiss (`n`).
Ship means a local copy. It does not upload or email the file.

## session-panel

| Command | Result |
| --- | --- |
| `/session-panel` | Show the Session pane |
| `/session-panel close` | Close the Session pane |

The pane opens at session start. A pane that opens without a command needs a wide window.
In a narrow window, run `/session-panel`.
In the Desktop app, the pane that opens at session start can stay out of sight. Run `/session-panel` to show it.

The pane has five cards. Each card opens or closes with its title, and keeps that state across sessions.

- **Progress** shows the task list of the Claude Code desktop app (`update_plan`).
  A `wrap_up` call marks all steps as done. Subagent calls do not change the list.
- **Outputs** lists the files that the session made for you, newest first.
  Files from the main agent and from subagents count. The card adds a file when:
  - A SendUserFile call sends it, or an Artifact call publishes it.
  - A Write call creates it. A Write that changes a file from before does not count.
  - A shell command names it and changes it while the command runs. Only these extensions count:
    `.pdf`, `.pptx`, `.docx`, `.xlsx`, `.html`, `.png`, `.jpg`, `.mp4`, `.mov`, `.zip`.
    The card does not examine a command that runs in the background.

  An Edit, a NotebookEdit, or a Write to an old file only moves a listed file to the top.
  The card does not add the agent's own files. These are scratchpad and `/tmp/` files, hidden
  files and folders such as `.claude` and `.git`, and files with the session ID in their path.
  For a file in the working directory, only the part of the path below that directory counts.
  Thus a worktree session under `.claude/worktrees/` shows its new files.

  A sent or published file is always added. Sent scratchpad files are dim. The list keeps 100 paths.
  A click opens the file in the desktop Files pane. The app opens only files in the working
  directory or a granted folder. Other files show a toast with the reason.
- **Used** shows one chip for each MCP server, skill, Web search, and Web fetch that the session used.
  The card does not show app servers (`ccd_*`) or servers that have an ID as their name.

- **Subagents** shows one row for each Agent call with its description and model.
  The first line of the card shows the rows that are done, the tokens of all rows, and
  the total price when every row has a price.
  While an agent runs, its critter walks along a track to a checkered finish line, and the
  row shows "running" and the tokens so far. An agent has no known total, so the position
  shows its time: it moves fast at first, then slower, and it reaches the line only when
  the agent is done. The terminal draws the track as dots.
  When the agent is done, the track changes to a KPI: the critter at the flag, then the tokens,
  the time, and the price in bold.
  The tokens and the price are sums over all the model calls of that agent. The tokens include
  input, output, cache read, and cache write tokens. The Agent result gives the tokens of the last
  call only, so the card does not use that number.
  The price is the API list price in US dollars. It is not a subscription bill.
  A cache write counts at the 5-minute rate. A Claude Haiku 5.5 call with a prompt over 100K tokens counts at the higher rate.
  The row shows no price if a call used a model that is not in the price table of the mod.
  The row shows only the time if the mod did not see the model calls of that agent.
- **Mods** lists the mods of the `claude-mods` and `nateherk-mods` marketplaces from the user
  `enabledPlugins` setting. Each row has a switch on its right side: a green line with the knob on
  the right means on, a red line with the knob on the left means off. The terminal draws it as text.
  A click on the switch runs `claude plugin enable` or `claude plugin disable`, then `/reload-plugins`.
  The row then watches this session for about six seconds and says what is true:
  "live" (on and loaded), "off" (off and not loaded), "not loaded here" or "still loaded here".
  A session that cannot reload plugins, such as one over a remote connection, keeps
  the old state until a new session starts. A toast says which case applies.
  The card refreshes after each turn, and "↻ Refresh" reads the state again.
  The list does not show `session-panel`.

The pane shows only the current session. It does not read other sessions or the transcript file.
It starts empty after the mod loads, because it counts only tool calls that it sees.

## session-goal

| Command | Result |
| --- | --- |
| `/sg [hint]` | Draft a goal, ask for approval, then start `/goal` |
| `/sg stop` | Clear the goal (`/goal clear`) |

`/session-goal` is an alias of `/sg`.
Run it after the work has started. Haiku (high effort) reads the newest chat text, about 6,000 characters without tool output.
It also reads the repository root, the branch, and the `BACKLOG.md` line of an item ID such as `JMC-136` that the hint or the chat names.
The main conversation gets nothing before the approval.

The dialog offers Approve and Cancel. Type a correction under Other to redraft, three times at most.
Haiku writes one measurable end state: the check that proves it, with its expected result, and one scope limit. It names only commands, files and IDs from the chat, the hint or the backlog line.
Approve runs `/goal` with the draft plus a fixed done-template: the checks passed, CI green, committed and pushed by the repository rules, plan files synced, no open items, and then `/session-handoff`.
The `/goal` evaluator reads only the transcript, so the template asks for the command and its output as the evidence for each clause.
The goal runs in rounds of 10 turns (the built-in `/goal` has no turn cap). A round ends with a `ROUND CAP:` message that lists what is left.
After 5 minutes the mod starts the next round, 3 times at most. Then it waits: your next reply starts it again and resets the count. A reply during the pause starts the round at once.
The condition is cut to the 4,000-character limit of `/goal`.
While a goal that `/sg` set is on, a band above the prompt shows it next to the other mods' cards.
The band shows the approved goal without the template, the round (for example `round 2 of 4`), and its state: `running`, `next round at 14:05`, or `waiting on you` after a DECISION, BLOCKED or last `ROUND CAP:` message.
On Desktop and in a wide terminal the band is a card with one bar segment for each round. In a narrow terminal it is one row.
The `stop goal` button (key `q` while the band has the focus) does the same as `/sg stop`. The handoff, `/sg stop` and `/goal clear` remove the band.
While `/rec` is on, the band leaves out the goal text, because it comes from the chat.
If Haiku fails, the draft is the hint or the previous draft. With neither, `/sg` sets no goal.
If a goal is already set, `/sg` asks before it replaces it.

A question that only you can answer pauses the goal: the last message names DECISION or BLOCKED, and the handoff does not run.
Your next typed reply sets the same goal again. After `/session-handoff` or `/aurora-core-kit:session-handoff` runs, a reply sets no goal.
If you stopped a turn to type `/sg` and then end it without a new goal (Cancel, Keep, or a failed draft), the mod resumes the stopped work.

---

Canonical source: [docs/reference/mods.md](https://github.com/wszaq/claude-mods/blob/main/docs/reference/mods.md).
Maintain the repository document first. Copy its updates to this wiki page before publication.
