const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const iconv = require('iconv-lite')
const { buildOrderTicket } = require('../order-ticket')
const { OnlineQueue } = require('../online-queue')

const ticket = {
  code: 'PED-2612-ABC123', createdAt: '2026-12-28T14:30:00Z', timeZone: 'America/Manaus', paid: false, repeated: false,
  recipient: 'Marina Souza', phone: '92999990001', address: { street: 'Rua de Teste, 10', district: 'Adrianópolis', zipCode: '69057-000' },
  items: [{ name: 'Conjunto Leg Cruzado', color: 'Vinho', size: 'P/M', sku: 'LEG-1', quantity: 1, totalPrice: 139.99 }],
  subtotal: 139.99, deliveryFee: 30, total: 169.99, url: 'https://loja.example/dashboard/vendas/abc',
}
const text = (order) => iconv.decode(buildOrderTicket(order), 'cp850')

function queue(answers, print = async () => {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'donnaticy-fila-'))
  const calls = []
  const fetchImpl = async (url, options) => {
    calls.push({ url, auth: options.headers.Authorization, body: JSON.parse(options.body) })
    const answer = answers.shift()
    if (answer instanceof Error) throw answer
    return { ok: answer.status < 400, status: answer.status, json: async () => answer.body }
  }
  const instance = new OnlineQueue({ file: path.join(dir, 'online.json'), print, fetchImpl, log: { error() {} } })
  instance.stopped = true // sem relógio: cada teste chama check()
  instance.connect('https://loja.example', 'segredo')
  return { instance, calls, file: path.join(dir, 'online.json') }
}
const job = { status: 200, body: { job: { id: 'j1', ticket } } }
const done = { status: 204 }

test('a ficha pede a conferência do Pix antes da separação', () => {
  const output = text(ticket)
  assert.ok(output.indexOf('CONFERIR PIX') < output.indexOf('SEPARAR 1 PEÇA'))
  for (const part of ['R$ 169,99', 'Vinho / TAM. P/M', 'Bairro Adrianópolis', '(92) 99999-0001', '10:30']) assert.ok(output.includes(part), part)
  assert.ok(text({ ...ticket, paid: true }).includes('PIX CONFIRMADO'))
  assert.ok(text({ ...ticket, repeated: true }).includes('2ª VIA'))
})
test('imprime, confirma e guarda a conexão para o próximo início', async () => {
  let printed = 0
  const { instance, calls, file } = queue([job, done], async () => { printed++ })
  assert.equal(await instance.check(), true)
  assert.equal(printed, 1)
  assert.deepEqual(calls.map((c) => [c.url, c.auth, c.body]), [
    ['https://loja.example/api/print-agent/next', 'Bearer segredo', {}],
    ['https://loja.example/api/print-agent/j1', 'Bearer segredo', { ok: true }],
  ])
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { url: 'https://loja.example', token: 'segredo' })
})
test('internet cai após o papel sair: confirma depois sem imprimir de novo', async () => {
  let printed = 0
  const { instance } = queue([job, new Error('fetch failed'), job, done], async () => { printed++ })
  await assert.rejects(instance.check())
  assert.equal(await instance.check(), true)
  assert.equal(printed, 1)
})
test('falha da impressora volta para o site e a ficha continua na fila', async () => {
  const { instance, calls } = queue([job, done], async () => { throw new Error('sem papel') })
  await assert.rejects(instance.check(), /sem papel/)
  assert.deepEqual(calls[1].body, { ok: false, error: 'sem papel' })
})
