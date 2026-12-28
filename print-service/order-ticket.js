const qrcode = require('qrcode-generator')
const { EscPosBuilder } = require('./escpos')
const { money, receiptDate } = require('./receipt-layout')

const QR_DOTS = 6

/** QR como imagem (GS v 0), o mesmo comando das etiquetas: não depende do modo QR da impressora. */
function qrRaster(text) {
  const qr = qrcode(0, 'M')
  qr.addData(text)
  qr.make()
  const size = qr.getModuleCount() * QR_DOTS
  const stride = Math.ceil(size / 8)
  const block = Buffer.alloc(stride * size)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (qr.isDark(Math.floor(y / QR_DOTS), Math.floor(x / QR_DOTS))) block[y * stride + (x >> 3)] |= 128 >> (x % 8)
    }
  }
  return Buffer.concat([Buffer.from([29, 118, 48, 0, stride, 0, size & 255, size >> 8]), block])
}

function phoneText(phone) {
  const digits = String(phone || '').replace(/\D/g, '')
  return digits.length === 11 ? `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7)}` : digits
}

/** Ficha de separação do pedido do site. A situação do Pix vem primeiro: a peça só sai depois de conferida. */
function buildOrderTicket(order) {
  if (!order || typeof order.code !== 'string' || !Array.isArray(order.items) || order.items.length === 0) throw new Error('Pedido inválido')
  const pieces = order.items.reduce((sum, item) => sum + Number(item.quantity), 0)
  const esc = new EscPosBuilder()
  esc.alignCenter().boldOn().sizeDouble().line('PEDIDO DO SITE').sizeNormal()
  if (order.repeated) esc.line('PODE SER 2ª VIA: CONFIRA O CÓDIGO')
  esc.boldOff().line(`${order.code}  ${receiptDate(order.createdAt, order.timeZone)}`).dashedLine()
  if (order.paid) {
    esc.boldOn().sizeDoubleHeight().line('PIX CONFIRMADO').sizeNormal().boldOff().line('Pode separar.')
  } else {
    esc.boldOn().sizeDouble().line('CONFERIR PIX').line(money(order.total)).sizeNormal().boldOff()
    esc.wrapped('Veja no app do banco se o valor caiu. Só depois separe as peças.')
  }
  esc.dashedLine().alignLeft().boldOn().line(`SEPARAR ${pieces} ${pieces === 1 ? 'PEÇA' : 'PEÇAS'}`).boldOff()
  for (const item of order.items) {
    esc.feed(1).boldOn().sizeDoubleHeight().wrapped(`[ ] ${item.quantity}x ${item.name}`)
      .wrapped(`${item.color} / TAM. ${String(item.size).toUpperCase()}`).sizeNormal().boldOff()
    esc.leftRight(item.sku, money(item.totalPrice))
  }
  esc.dashedLine().boldOn().line('ENTREGAR PARA').sizeDoubleHeight().wrapped(order.recipient).sizeNormal().boldOff()
  esc.line(`WhatsApp ${phoneText(order.phone)}`)
  const address = order.address || {}
  esc.wrapped(address.street)
  if (address.complement) esc.wrapped(address.complement)
  esc.boldOn().wrapped(`Bairro ${address.district}`).boldOff().line(`CEP ${address.zipCode} - Manaus/AM`)
  if (order.notes) esc.feed(1).boldOn().line('RECADO').boldOff().wrapped(order.notes)
  esc.dashedLine().leftRight('Peças', money(order.subtotal)).leftRight('Entrega', money(order.deliveryFee))
  esc.boldOn().leftRight('TOTAL NO PIX', money(order.total)).boldOff()
  esc.dashedLine().alignCenter().wrapped('Aponte a câmera do celular para confirmar o Pix e avançar o pedido').feed(1)
  esc.push(qrRaster(order.url)).feed(1)
  return esc.alignLeft().cut().toBuffer()
}

module.exports = { buildOrderTicket }
