import * as esbuild from 'esbuild'
import { copyFile, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'

const outdir = 'out/renderer'
const staticFiles = ['src/renderer/index.html', 'src/renderer/logo.svg']
const watch = process.argv.includes('--watch')

async function copyStatic() {
  await mkdir(outdir, { recursive: true })
  for (const file of staticFiles) {
    await copyFile(file, `${outdir}/${file.split('/').pop()}`)
  }
}

function packageDir(input) {
  const match = input.match(/^(.*node_modules\/(?:@[^/]+\/)?[^/]+)\//)
  return match ? match[1] : null
}

async function licenseText(dir) {
  const name = (await readdir(dir)).find((file) => /^(licen[cs]e|copying)/i.test(file))
  return name ? (await readFile(`${dir}/${name}`, 'utf8')).trim() : 'No license file is included in this package.'
}

async function writeNotices(metafile) {
  const dirs = [...new Set(Object.keys(metafile.inputs).map(packageDir).filter(Boolean))].sort()
  const sections = []
  for (const dir of dirs) {
    const pkg = JSON.parse(await readFile(`${dir}/package.json`, 'utf8'))
    const license = typeof pkg.license === 'string' ? pkg.license : 'see below'
    sections.push(`${pkg.name} ${pkg.version} (${license})\n\n${await licenseText(dir)}`)
  }
  const header = 'EZ-Markdown includes the following third-party software.'
  await writeFile(`${outdir}/THIRD-PARTY-NOTICES.txt`, [header, ...sections].join(`\n\n${'='.repeat(72)}\n\n`) + '\n')
}

const finishPlugin = {
  name: 'finish',
  setup(build) {
    build.onEnd(async (result) => {
      if (result.errors.length > 0) return
      await copyStatic()
      await writeNotices(result.metafile)
    })
  },
}

const options = {
  entryPoints: ['src/renderer/app.js'],
  bundle: true,
  format: 'esm',
  splitting: true,
  minify: true,
  metafile: true,
  platform: 'browser',
  target: 'chrome140',
  outdir,
  loader: { '.woff2': 'file', '.woff': 'file', '.ttf': 'file' },
  logLevel: 'info',
  plugins: [finishPlugin],
}

await rm(outdir, { recursive: true, force: true })

if (watch) {
  const context = await esbuild.context(options)
  await context.watch()
} else {
  await esbuild.build(options)
}
