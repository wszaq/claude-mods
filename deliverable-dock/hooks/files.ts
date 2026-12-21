// The files that a shell command names, as absolute paths.
// A hooks module imports only files of its own plugin, so each mod has a copy. Keep the copies identical.

// `~` and `..` resolved, without a look at the disk.
export function absolute(path: string, cwd: string, home: string): string {
  const full = path === '~' ? home : path.startsWith('~/') ? home + path.slice(1) : path.startsWith('/') ? path : `${cwd}/${path}`
  const parts: string[] = []
  for (const part of full.split('/')) {
    if (part === '..') parts.pop()
    else if (part && part !== '.') parts.push(part)
  }
  return '/' + parts.join('/')
}

// The extension in lower case with its dot. A dotfile such as `.zip` has none.
export function extOf(path: string): string {
  const name = path.slice(path.lastIndexOf('/') + 1)
  const dot = name.lastIndexOf('.')
  return dot > 0 ? name.slice(dot).toLowerCase() : ''
}

// Finds `out.pdf`, `"My Deck.pdf"`, `--out=out.pdf`, `--out="My Deck.pdf"` and `>out.html`.
// A word need not be a file: the caller looks at the disk.
export function commandFiles(command: string, extensions: Set<string>, cwd: string, home: string): string[] {
  const words = command.match(/(?:"(?:\\.|[^"\\])*"|'[^']*'|[^\s"'])+/g) ?? []
  return words
    .map(word => word.replace(/"((?:\\.|[^"\\])*)"|'([^']*)'/g, (_, double, single) => double ?? single))
    .map(word => word.replace(/[;,)]$/, '').replace(/^-[^=]*=|^(?:\d|&)?[<>]+/, ''))
    .filter(word => extensions.has(extOf(word)))
    .map(word => absolute(word, cwd, home))
}
