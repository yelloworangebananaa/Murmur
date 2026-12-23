// Renders the film with headless Chrome and ffmpeg. No packages needed: node render.mjs <mode> [--key value]
//   film   full render, segments in parallel      node render.mjs film --out /tmp/film.mkv --width 1920 --samples 12 --workers 3
//   sheet  contact sheet of every Nth frame       node render.mjs sheet --out /tmp/sheet.png --from 0 --to 480 --step 15
//   still  one frame                              node render.mjs still --out /tmp/poster.png --from 5340
import http from 'node:http'
import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, extname, normalize } from 'node:path'

const here = import.meta.dirname, mode = process.argv[2] || 'film', arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i < 0 ? d : process.argv[i + 1] }
const FPS = 60, TOTAL = 2940
const from = +arg('from', 0), to = mode === 'still' ? from + 1 : +arg('to', TOTAL), step = +arg('step', mode === 'sheet' ? 15 : 1)
const width = +arg('width', mode === 'sheet' ? 480 : 1920), height = Math.round((width * 9) / 16), samples = +arg('samples', mode === 'sheet' ? 4 : 12), out = arg('out')
const workers = mode === 'film' ? +arg('workers', 3) : 1
if (!out) throw new Error('--out is required')
const CHROME = process.env.CHROME || { darwin: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', win32: 'C:/Program Files/Google/Chrome/Application/chrome.exe' }[process.platform] || 'google-chrome'
const tmp = mkdtempSync(join(arg('tmp', tmpdir()), 'overprint-film-'))
const run = (args, stdin) => { const p = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], { stdio: [stdin ? 'pipe' : 'ignore', 'inherit', 'inherit'] }); p.stdin?.on('error', () => {}); return { p, done: new Promise((ok, no) => p.on('exit', (c) => (c ? no(new Error('ffmpeg ' + c)) : ok()))) } }
const raw = ['-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${width}x${height}`, '-r', String(FPS), '-i', '-']
const bt709 = ['-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv']

const jobs = Array.from({ length: workers }, (_, i) => {
  const n = Math.ceil((to - from) / workers), a = from + i * n, b = Math.min(to, a + n), count = Math.ceil((b - a) / step)
  const file = mode === 'film' ? join(tmp, `seg${i}.mkv`) : out
  const enc = mode === 'film' ? ['-vf', 'scale=out_color_matrix=bt709:out_range=tv', '-c:v', 'libx264', '-preset', 'veryfast', '-qp', '6', '-pix_fmt', 'yuv420p', ...bt709, file]
    : mode === 'sheet' ? ['-vf', `tile=${arg('cols', 5)}x${Math.ceil(count / +arg('cols', 5))}:padding=6:color=gray`, '-frames:v', '1', file] : ['-frames:v', '1', file]
  return { a, b, file, ff: run([...raw, ...enc], true), n: 0 }
})
const done = jobs.map((j) => new Promise((ok) => (j.ok = ok)))
const types = { '.html': 'text/html', '.js': 'text/javascript', '.woff2': 'font/woff2' }
const server = http.createServer(async (q, r) => {
  const u = new URL(q.url, 'http://x')
  if (q.method === 'POST') {
    const parts = []; for await (const c of q) parts.push(c)
    const body = Buffer.concat(parts), j = jobs[+u.searchParams.get('job')]
    if (u.pathname === '/error') { console.error('PAGE ERROR', body.toString()); process.exitCode = 1; j.ok() }
    if (u.pathname === '/frame') { j.n++; if (!j.ff.p.stdin.write(body)) await Promise.race([new Promise((ok) => j.ff.p.stdin.once('drain', ok)), j.ff.done]) }
    if (u.pathname === '/done') j.ok()
    return r.end()
  }
  try {
    const p = normalize(u.pathname === '/' ? '/index.html' : u.pathname)
    const f = p.startsWith('/fonts/') ? join(here, '..', p) : join(here, p)
    r.setHeader('content-type', types[extname(f)] || 'application/octet-stream'); r.end(readFileSync(f))
  } catch { r.statusCode = 404; r.end() }
})
await new Promise((ok) => server.listen(0, '127.0.0.1', ok))
const port = server.address().port, t0 = Date.now()
const chromes = jobs.map((j, i) => spawn(CHROME, ['--headless=new', `--user-data-dir=${join(tmp, 'c' + i)}`, '--no-first-run', '--no-default-browser-check', '--use-angle=' + (process.platform === 'darwin' ? 'metal' : 'default'), '--enable-gpu', '--ignore-gpu-blocklist', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--window-size=800,600',
  `http://127.0.0.1:${port}/?job=${i}&from=${j.a}&to=${j.b}&step=${step}&width=${width}&samples=${samples}`], { stdio: 'ignore' }))
const tick = mode === 'film' && setInterval(() => console.log(`${((Date.now() - t0) / 1000) | 0}s`, jobs.map((j) => `${j.n}/${j.b - j.a}`).join('  ')), 15000)
await Promise.all(done); clearInterval(tick)
for (const j of jobs) j.ff.p.stdin.end()
await Promise.all(jobs.map((j) => j.ff.done))
await Promise.all(chromes.map((c) => new Promise((ok) => { c.on('exit', ok); c.kill() })))
server.close(); server.closeAllConnections()
if (mode === 'film') { writeFileSync(join(tmp, 'list.txt'), jobs.map((j) => `file '${j.file}'`).join('\n')); await run(['-f', 'concat', '-safe', '0', '-i', join(tmp, 'list.txt'), '-c', 'copy', out]).done }
rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
console.log(`${out}  ${((Date.now() - t0) / 1000).toFixed(1)}s`)
