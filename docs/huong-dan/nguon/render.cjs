// in index.html ra PDF A4 ngang: Electron render.cjs <html> <pdf>
const { app, BrowserWindow } = require('electron')
const fs = require('node:fs')
const [html, out] = process.argv.slice(-2)
app.whenReady().then(async () => {
  const w = new BrowserWindow({ show: false, width: 1123, height: 794 })
  await w.loadFile(html)
  await w.webContents.executeJavaScript('document.fonts.ready.then(() => Promise.all([...document.images].map(i => i.complete ? 1 : new Promise(r => { i.onload = i.onerror = r })))).then(() => new Promise(r => setTimeout(r, 600))).then(() => [...document.fonts].filter(f => f.status === "loaded").map(f => f.family).join(","))').then((f) => console.log('fonts:', f))
  const pdf = await w.webContents.printToPDF({ printBackground: true, preferCSSPageSize: true, margins: { marginType: 'none' } })
  fs.writeFileSync(out, pdf)
  console.log('ok', out, (pdf.length / 1e6).toFixed(1) + ' MB')
  app.quit()
})
