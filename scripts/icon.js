const { app, BrowserWindow } = require('electron')
const fs = require('fs')
const path = require('path')

const BLUE = '#1d72e8'
const FONT = 'font-family="Segoe UI, Arial, sans-serif" font-weight="700" font-size="100"'
const CAP_HEIGHT = 70.31
const LEFT_BEARING = 7.81
const STROKE = 17.2
const LETTER_GAP = 14.45
const ARROW_ARM = 24
const EZ_WIDTH = 140.48
const M_WIDTH = 81.25
const LINE_GAP = 20
const SIDE = 180

const ICO_SIZES = [16, 24, 32, 48, 64, 128, 256]
const PNG_SIZE = 512

function arrowPath(cx, baseline) {
  const tip = baseline - (STROKE / 2) * Math.SQRT2
  const top = baseline - CAP_HEIGHT
  return `M${cx} ${top}V${tip}M${cx - ARROW_ARM} ${tip - ARROW_ARM}L${cx} ${tip}L${cx + ARROW_ARM} ${tip - ARROW_ARM}`
}

function iconSvg() {
  const arrowHalf = ARROW_ARM + STROKE / (2 * Math.SQRT2)
  const width = M_WIDTH + LETTER_GAP + arrowHalf * 2
  const height = CAP_HEIGHT * 2 + LINE_GAP
  const left = (SIDE - width) / 2
  const top = (SIDE - height) / 2
  const firstBaseline = top + CAP_HEIGHT
  const secondBaseline = top + height
  const ezX = left + (width - EZ_WIDTH) / 2 - LEFT_BEARING
  const arrowX = left + M_WIDTH + LETTER_GAP + arrowHalf
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${SIDE} ${SIDE}">
<text x="${ezX}" y="${firstBaseline}" ${FONT} fill="${BLUE}">EZ-</text>
<text x="${left - LEFT_BEARING}" y="${secondBaseline}" ${FONT} fill="${BLUE}">M</text>
<path d="${arrowPath(arrowX, secondBaseline)}" fill="none" stroke="${BLUE}" stroke-width="${STROKE}"/>
</svg>`
}

function rasterize(svg, sizes) {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => {
      resolve(sizes.map((size) => {
        const canvas = document.createElement('canvas')
        canvas.width = size
        canvas.height = size
        canvas.getContext('2d').drawImage(image, 0, 0, size, size)
        return canvas.toDataURL('image/png').split(',')[1]
      }))
    }
    image.onerror = () => reject(new Error('Could not load icon svg'))
    image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)
  })
}

function buildIco(pngs, sizes) {
  const header = Buffer.alloc(6 + 16 * pngs.length)
  header.writeUInt16LE(0, 0)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(pngs.length, 4)
  let offset = header.length
  pngs.forEach((png, i) => {
    const entry = 6 + 16 * i
    const size = sizes[i] >= 256 ? 0 : sizes[i]
    header.writeUInt8(size, entry)
    header.writeUInt8(size, entry + 1)
    header.writeUInt8(0, entry + 2)
    header.writeUInt8(0, entry + 3)
    header.writeUInt16LE(1, entry + 4)
    header.writeUInt16LE(32, entry + 6)
    header.writeUInt32LE(png.length, entry + 8)
    header.writeUInt32LE(offset, entry + 12)
    offset += png.length
  })
  return Buffer.concat([header, ...pngs])
}

async function main() {
  const win = new BrowserWindow({ show: false, webPreferences: { offscreen: true } })
  await win.loadURL('data:text/html,<!doctype html><title>icon</title>')
  const sizes = [PNG_SIZE, ...ICO_SIZES]
  const script = `(${rasterize.toString()})(${JSON.stringify(iconSvg())}, ${JSON.stringify(sizes)})`
  const encoded = await win.webContents.executeJavaScript(script)
  const pngs = encoded.map((data) => Buffer.from(data, 'base64'))
  const outDir = path.join(__dirname, '..', 'build')
  fs.mkdirSync(outDir, { recursive: true })
  fs.writeFileSync(path.join(outDir, 'icon.png'), pngs[0])
  fs.writeFileSync(path.join(outDir, 'icon.ico'), buildIco(pngs.slice(1), ICO_SIZES))
}

app.whenReady()
  .then(main)
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
  .finally(() => app.quit())
