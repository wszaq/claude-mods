# Mods share code as identical copies, and shared code takes closures

A hooks module can import only files of its own plugin, and each mod installs alone. So code that several mods need is a file that each mod carries in identical form. One mod holds the source (`close-gate/hooks/` for most files), and `scripts/check-shared-copies.sh` checks the rest.

Claude Code also scans a module before it loads: `$` can go only to a function declared at the top of a file of the plugin, and `read` and `update` need an atom that the same file declares. So a shared function cannot take a callback with a `$` parameter, or an atom. The mod passes a closure over its own `$` and atoms, as `band($, e, next, draw)` does.

## Considered Options

- One shared plugin that the others depend on: a mod would no longer install alone.
- A build step that inlines the shared code: the repository has no build, and the installed source would differ from the reviewed source.
