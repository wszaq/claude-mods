# claude-mods

Small plugins that watch a Claude Code session and show what they find beside the chat.

## Language

**Mod**:
One plugin of this repository. It installs alone, without the other mods.
_Avoid_: extension, add-on

**Band**:
The part of the row above the prompt that one **mod** draws. Bands of several mods show together.
_Avoid_: banner, bar, status line

**Footer note**:
The short text that a **mod** adds to the session modes in the footer.
_Avoid_: mode, badge

**Chat color**:
The color that stands for one chat in every **mod**. Cache Keeper picks it, or the session id decides it.
_Avoid_: session color, theme

**Critter**:
The small pixel figure in the **chat color**. Its pose shows a state.
_Avoid_: avatar, mascot

**Live session**:
A session that a person can see: an interactive terminal, or one that the desktop app is connected to. A `-p` run is not live.
_Avoid_: interactive session, attached session

**Shared copy**:
A source file that several **mods** carry in identical form.
_Avoid_: library, common package
