# EZ-Markdown

A small markdown editor for Windows with a live split preview.

![EZ-Markdown](build/logo.svg)

## Features

- Editor and preview side by side, with synced scrolling. Switch to editor only or preview only with Ctrl+1, Ctrl+2 and Ctrl+3.
- Reads most markdown flavors and picks one automatically from the file extension and contents: CommonMark, GitHub, Obsidian, Pandoc, R Markdown, Quarto, MDX and MultiMarkdown. The format menu in the bottom left lets you override it.
- GitHub tables, task lists, alerts and footnotes. Obsidian callouts, wikilinks and embeds. YAML and TOML front matter. Definition lists, abbreviations, highlights, sub and superscript, emoji shortcodes.
- Math with KaTeX: `$...$`, `$$...$$`, `\(...\)`, `\[...\]`, `` $`...`$ ``, `\begin{align}` and friends, plus ```` ```math ```` and ```` ```asciimath ```` blocks.
- Mermaid diagrams and syntax highlighting.
- Follows the Windows light or dark theme.
- When you close the window, files you opened are saved. New files ask before closing.
- If another program changes the open file, EZ-Markdown reloads it when you have no unsaved edits, and asks before overwriting it when you do.
- Opens UTF-8 and UTF-16 files and saves them back with the same encoding and line endings.
- Right-click any file and choose "Open with EZ-Markdown". On Windows 11 it is under "Show more options".

## Install

Download `EZ-Markdown-Setup-<version>.exe` from [Releases](https://github.com/Peeksxx/ez-markdown/releases) and run it. It installs for your user account only and does not need admin rights.

Windows may show a SmartScreen warning because the installer is not code signed. Click "More info" and then "Run anyway".

## Uninstall

Open Settings, go to Apps, then Installed apps, find EZ-Markdown and choose Uninstall. You can also run `Uninstall EZ-Markdown.exe` from the install folder, which is `%LOCALAPPDATA%\Programs\EZ-Markdown` by default.

## Shortcuts

| Action | Keys |
| --- | --- |
| New | Ctrl+N |
| New window | Ctrl+Shift+N |
| Open | Ctrl+O |
| Save | Ctrl+S |
| Save as | Ctrl+Shift+S |
| Editor / Split / Preview | Ctrl+1 / Ctrl+2 / Ctrl+3 |
| Sync scroll on or off | Ctrl+Shift+Y |
| Find | Ctrl+F |

Press Alt to show the menu bar.

## Build from source

You need [Node.js](https://nodejs.org) 22 or newer.

```
npm install
npm start
```

To build the installer:

```
npm run dist
```

The installer is written to `dist/`.

## License

EZ-Markdown is source available, not open source. You can read the code, build it and use the app for anything, including work. You can't copy, modify or redistribute the code. See [LICENSE](LICENSE) for the exact terms.
