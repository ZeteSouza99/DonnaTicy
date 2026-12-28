const { test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'donnaticy-print-http-'))
process.env.DONNATICY_PRINT_CONFIG = path.join(temp, 'config.json')
process.env.ALLOWED_ORIGINS = 'https://donnaticy.vercel.app'
process.env.PRINTER_NAME = 'FILA-SIMULADA'
fs.writeFileSync(process.env.DONNATICY_PRINT_CONFIG, JSON.stringify({ installationId: 'isolated-test' }))
let jobs = 0
let fail = false
const printer = require('../win-print')
printer.printRaw = async () => { jobs++; if (fail) throw Error('spooler simulado indisponivel') }
const { app } = require('../server')
let server, base
before(async () => {
  await new Promise((resolve) => { server = app.listen(0, '127.0.0.1', resolve) })
  base = `http://127.0.0.1:${server.address().port}`
})
after(async () => {
  server.closeAllConnections()
  await new Promise(resolve => server.close(resolve))
  fs.rmSync(temp, { recursive: true }) // mkdtemp conhecido, exclusivo deste teste
})
const payload = { type: 'sale_receipt', data: { code: 'TESTE', createdAt: '2026-11-14T12:00:00Z', items: [], subtotal: 0, discountTotal: 0, total: 0, payments: [] } }
const post = (origin, body=payload) => fetch(base + '/print', { method:'POST', headers:{ Origin:origin, 'Content-Type':'application/json' }, body:JSON.stringify(body) })

test('status identifica a instalacao sem imprimir', async () => {
  const response = await fetch(base + '/status')
  assert.equal(response.status, 200)
  const status = await response.json()
  assert.equal(status.service, 'donnaticy-print')
  assert.equal(status.installationId, 'isolated-test')
  assert.equal(status.printer, 'FILA-SIMULADA')
  assert.equal(jobs, 0)
})
test('origem externa nao envia nada ao spooler', async () => {
  assert.equal((await post('https://outro-site.example')).status, 403)
  assert.equal(jobs, 0)
})
test('preflight autoriza apenas a origem configurada', async () => {
  const response = await fetch(base + '/print', { method:'OPTIONS', headers:{ Origin:'https://donnaticy.vercel.app', 'Access-Control-Request-Method':'POST', 'Access-Control-Request-Private-Network':'true' } })
  assert.equal(response.headers.get('access-control-allow-origin'), 'https://donnaticy.vercel.app')
  assert.equal(response.headers.get('access-control-allow-private-network'), 'true')
})
test('tipo invalido nao imprime', async () => {
  assert.equal((await post('https://donnaticy.vercel.app', { type:'other', data:{} })).status, 400)
  assert.equal(jobs, 0)
})
test('envio valido recebe confirmacao da fila simulada', async () => {
  assert.deepEqual(await (await post('https://donnaticy.vercel.app')).json(), { success:true })
  assert.equal(jobs, 1)
})
test('conexao com o site exige origem autorizada e credencial', async () => {
  const connect = (origin, body) => fetch(base + '/connect', { method:'POST', headers:{ ...(origin && { Origin:origin }), 'Content-Type':'application/json' }, body:JSON.stringify(body) })
  assert.equal((await connect('https://outro-site.example', { token:'a'.repeat(64) })).status, 403)
  assert.equal((await connect(null, { token:'a'.repeat(64) })).status, 400)
  assert.equal((await connect('https://donnaticy.vercel.app', { token:'curto' })).status, 400)
  assert.equal((await (await fetch(base + '/status')).json()).onlineOrders.configured, false)
})
test('etiquetas de produto vao para a fila em um unico trabalho', async () => {
  const labels = { type:'product_labels', data:{ labels:[{ productName:'Legging', price:189.9, barcode:'2000000012346', sku:'LEG-M', copies:3 }] } }
  assert.deepEqual(await (await post('https://donnaticy.vercel.app', labels)).json(), { success:true })
  assert.equal(jobs, 2)
})
test('etiqueta invalida nao imprime', async () => {
  const response = await post('https://donnaticy.vercel.app', { type:'product_labels', data:{ labels:[{ productName:'Legging', price:10, sku:'LEG-M', copies:100 }] } })
  assert.equal(response.status, 400)
  assert.match((await response.json()).error, /Cópias/)
  assert.equal(jobs, 2)
})
test('falha da fila nao vira sucesso e nao e reenviada', async () => {
  fail = true
  const response = await post('https://donnaticy.vercel.app')
  assert.equal(response.status, 500)
  assert.match((await response.json()).error, /spooler simulado/)
  assert.equal(jobs, 3)
})

test('envia a tira completa em um trabalho e recusa um lote invalido sem tocar na fila', async () => {
  fail = false
  const before = jobs
  const label = { productName:'Regata', price:59.9, barcode:'2000000012346', sku:'REG-M', copies:6 }
  const send = labels => post('https://donnaticy.vercel.app', { type:'product_label_strip', data:{ labels } })
  assert.deepEqual(await (await send([label])).json(), { success:true })
  assert.equal((await send([label, { ...label, copies:0 }])).status, 400)
  assert.equal(jobs, before + 1)
})

test('envia etiqueta de produto simples com EAN de fábrica à fila simulada',async()=>{
  const before=jobs
  const res=await post('https://donnaticy.vercel.app',{type:'product_label_strip_factory_ean',data:{labels:[{simple:true,productName:'Chá',price:10,barcode:'00000017',sku:'TESTE-INTERNO'}]}})
  assert.deepEqual(await res.json(),{success:true})
  assert.equal(jobs,before+1)
})
