import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  closeCashShift,
  createCashSale,
  getCashSale,
  getCashShift,
  getCurrentCashShift,
  getProductByEan,
  listCashShifts,
  listProducts,
  openCashShift,
  reactivateCashSale,
  updateCashSale,
  voidCashSale,
} from '../../lib/api.js'
import { isValidEan13, normalizeEan13Code } from '../../lib/ean13.js'
import { useAuth } from '../../lib/authContext.js'
import { useNotifications } from '../../lib/notificationsContext.js'
import ConfirmDialog from '../ConfirmDialog.jsx'

const PAYMENT_METHODS = [
  'EFECTIVO',
  'TARJETA_DEBITO',
  'TARJETA_CREDITO',
  'TRANSFERENCIA',
  'QR',
  'COMBINADO',
]

const PAYMENT_LABELS = {
  EFECTIVO: 'Efectivo',
  TARJETA_DEBITO: 'Tarjeta débito',
  TARJETA_CREDITO: 'Tarjeta crédito',
  TRANSFERENCIA: 'Transferencia',
  QR: 'QR',
  COMBINADO: 'Combinado',
}

const NON_COMBO_METHODS = PAYMENT_METHODS.filter((method) => method !== 'COMBINADO')

const currencyFormatter = new Intl.NumberFormat('es-AR', {
  style: 'currency',
  currency: 'ARS',
  maximumFractionDigits: 2,
})

function formatCurrency(value) {
  return currencyFormatter.format(Number(value) || 0)
}

function formatDateTime(value) {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  return date.toLocaleString('es-AR', {
    dateStyle: 'short',
    timeStyle: 'short',
  })
}

function roundToCents(value) {
  const number = Number(value)
  if (!Number.isFinite(number)) return 0
  return Math.round((number + Number.EPSILON) * 100) / 100
}

function newKey() {
  return globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`
}

function createComboParts() {
  return [
    { key: newKey(), method: 'EFECTIVO', amount: '' },
    { key: newKey(), method: 'TARJETA_DEBITO', amount: '' },
  ]
}

function createCartLine(product) {
  return {
    productId: product.id,
    name: product.name,
    ean13Code: product.ean13Code ?? '',
    unitPrice: Number(product.salePrice) || 0,
    stock: Number(product.currentStock) || 0,
    quantity: 1,
    bonificationType: 'NONE',
    bonificationValue: '',
  }
}

function calculateLinePreview(item) {
  const gross = roundToCents((Number(item.quantity) || 0) * (Number(item.unitPrice) || 0))
  const valueText = String(item.bonificationValue ?? '').trim()
  let discount = 0
  let error = ''

  if (item.bonificationType === 'PORCENTAJE' && valueText !== '') {
    const percent = Number(valueText)
    if (!Number.isFinite(percent) || !Number.isInteger(percent) || percent < 0 || percent > 100) {
      error = 'El porcentaje debe ser un entero entre 0 y 100.'
    } else {
      discount = roundToCents((gross * percent) / 100)
    }
  } else if (item.bonificationType === 'MONTO' && valueText !== '') {
    const amount = Number(valueText)
    if (!Number.isFinite(amount) || amount < 0) {
      error = 'Ingresá un monto de descuento válido.'
    } else if (roundToCents(amount) > gross) {
      error = 'El descuento no puede superar el subtotal del ítem.'
    } else {
      discount = roundToCents(amount)
    }
  }

  if (error) discount = 0

  return {
    gross,
    discount,
    subtotal: roundToCents(gross - discount),
    error,
  }
}

function buildItemsPayload(cart) {
  return cart.map((item) => {
    const valueText = String(item.bonificationValue ?? '').trim()
    let bonification = null
    if (item.bonificationType !== 'NONE') {
      bonification = {
        type: item.bonificationType,
        value: valueText === '' ? 0 : Number(valueText),
      }
    }
    return { productId: item.productId, quantity: item.quantity, bonification }
  })
}

function ReceiptTicket({ sale }) {
  const isVoided = sale.status === 'ANULADA'

  return (
    <div className="mx-auto w-full max-w-sm font-mono text-xs text-slate-900">
      <div className="text-center">
        <p className="text-base font-bold">Vinoteca Sakura</p>
        <p className="mt-1">Comprobante no fiscal</p>
        <p className="mt-1 font-semibold">Venta #{sale.id}</p>
        {isVoided && <p className="mt-1 font-bold">*** VENTA ANULADA ***</p>}
      </div>

      <div className="mt-3 border-t border-dashed border-slate-400 pt-2">
        <p>Fecha: {formatDateTime(sale.createdAt)}</p>
        <p>Turno: #{sale.shiftId}</p>
        <p>Cajero: {sale.cashierName ?? '—'}</p>
      </div>

      <div className="mt-2 border-t border-dashed border-slate-400 pt-2">
        {(sale.items ?? []).map((item) => (
          <div
            key={item.id ?? item.productId}
            className="mb-2 last:mb-0"
          >
            <div className="flex justify-between gap-2">
              <span>
                {item.quantity} × {item.productName ?? item.productId}
              </span>
              <span>{formatCurrency(item.subtotal)}</span>
            </div>
            <div className="flex justify-between gap-2 text-[10px] text-slate-600">
              <span>{formatCurrency(item.unitPrice)} c/u</span>
              {item.bonification > 0 && (
                <span>Descuento −{formatCurrency(item.bonification)}</span>
              )}
            </div>
          </div>
        ))}
      </div>

      <div className="mt-2 border-t border-dashed border-slate-400 pt-2">
        <div className="flex justify-between">
          <span>Subtotal</span>
          <span>{formatCurrency(sale.subtotal)}</span>
        </div>
        {sale.totalBonification > 0 && (
          <div className="flex justify-between">
            <span>Descuentos</span>
            <span>−{formatCurrency(sale.totalBonification)}</span>
          </div>
        )}
        <div className="mt-1 flex justify-between text-sm font-bold">
          <span>TOTAL</span>
          <span>{formatCurrency(sale.total)}</span>
        </div>
      </div>

      <div className="mt-2 border-t border-dashed border-slate-400 pt-2">
        <p>Pago: {PAYMENT_LABELS[sale.paymentMethod] ?? sale.paymentMethod}</p>
        {sale.paymentDetail?.received !== undefined && (
          <>
            <div className="flex justify-between">
              <span>Recibido</span>
              <span>{formatCurrency(sale.paymentDetail.received)}</span>
            </div>
            <div className="flex justify-between">
              <span>Vuelto</span>
              <span>{formatCurrency(sale.paymentDetail.change)}</span>
            </div>
          </>
        )}
        {sale.paymentMethod === 'COMBINADO' &&
          (sale.paymentDetail?.parts ?? []).map((part, index) => (
            <div
              key={`${part.method}-${index}`}
              className="flex justify-between"
            >
              <span>{PAYMENT_LABELS[part.method] ?? part.method}</span>
              <span>{formatCurrency(part.amount)}</span>
            </div>
          ))}
      </div>

      <p className="mt-3 text-center">¡Gracias por su compra!</p>
    </div>
  )
}

function createEditLineFromSaleItem(item, products) {
  const product = products.find((candidate) => candidate.id === item.productId)
  const originalQuantity = Number(item.quantity) || 0
  const currentStock = product ? Number(product.currentStock) || 0 : 0
  const discount = Number(item.bonification) || 0

  return {
    productId: item.productId,
    name: product?.name ?? item.productName ?? item.productId,
    ean13Code: product?.ean13Code ?? item.ean13Code ?? '',
    unitPrice: Number(product?.salePrice ?? item.unitPrice) || 0,
    stock: currentStock + originalQuantity,
    originalQuantity,
    quantity: originalQuantity,
    bonificationType: discount > 0 ? 'MONTO' : 'NONE',
    bonificationValue: discount > 0 ? String(discount) : '',
  }
}

function EditSaleModal({ sale, products, onClose, onSaved }) {
  const [lines, setLines] = useState(() =>
    (sale.items ?? []).map((item) => createEditLineFromSaleItem(item, products)),
  )
  const [originalQuantities] = useState(
    () =>
      new Map(
        (sale.items ?? []).map((item) => [
          item.productId,
          Number(item.quantity) || 0,
        ]),
      ),
  )
  const [productSearch, setProductSearch] = useState('')
  const [paymentMethod, setPaymentMethod] = useState(sale.paymentMethod ?? '')
  const [cashReceived, setCashReceived] = useState(() => {
    if (sale.paymentMethod !== 'EFECTIVO') return ''
    const received = sale.paymentDetail?.received
    return received === undefined || received === null ? '' : String(received)
  })
  const [comboParts, setComboParts] = useState(() => {
    const savedParts = sale.paymentDetail?.parts
    if (
      sale.paymentMethod === 'COMBINADO' &&
      Array.isArray(savedParts) &&
      savedParts.length >= 2
    ) {
      return savedParts.map((part) => ({
        key: newKey(),
        method: part.method,
        amount: String(part.amount ?? ''),
      }))
    }
    return createComboParts()
  })
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const discountInputRefs = useRef(new Map())
  const [pendingDiscountFocus, setPendingDiscountFocus] = useState(null)

  useEffect(() => {
    if (!pendingDiscountFocus) return
    const input = discountInputRefs.current.get(pendingDiscountFocus)
    if (!input) return
    input.focus({ preventScroll: true })
    input.select()
    setPendingDiscountFocus(null)
  }, [pendingDiscountFocus, lines])

  const calculatedLines = useMemo(
    () =>
      lines.map((line) => ({
        ...line,
        ...calculateLinePreview(line),
      })),
    [lines],
  )

  const totals = useMemo(() => {
    let gross = 0
    let bonification = 0
    let total = 0
    let hasErrors = false

    for (const line of calculatedLines) {
      gross += line.gross
      bonification += line.discount
      total += line.subtotal
      if (line.error) hasErrors = true
    }

    return {
      gross: roundToCents(gross),
      bonification: roundToCents(bonification),
      total: roundToCents(total),
      hasErrors,
    }
  }, [calculatedLines])

  const cashPreview = useMemo(() => {
    const text = String(cashReceived ?? '').trim()
    if (text === '') {
      return { received: totals.total, change: 0, valid: true, error: '' }
    }

    const received = Number(text)
    if (!Number.isFinite(received) || received < 0) {
      return { received: 0, change: 0, valid: false, error: 'Ingresá un monto válido.' }
    }

    const change = roundToCents(received - totals.total)
    if (change < 0) {
      return {
        received: roundToCents(received),
        change: 0,
        valid: false,
        error: `Faltan ${formatCurrency(Math.abs(change))}.`,
      }
    }

    return { received: roundToCents(received), change, valid: true, error: '' }
  }, [cashReceived, totals.total])

  const comboPreview = useMemo(() => {
    const parts = comboParts.map((part) => {
      const text = String(part.amount ?? '').trim()
      const amount = text === '' ? 0 : Number(text)
      const validAmount = Number.isFinite(amount) && amount > 0
      return {
        ...part,
        amountNumber: Number.isFinite(amount) ? roundToCents(amount) : 0,
        validAmount,
      }
    })

    const sum = roundToCents(parts.reduce((accumulator, part) => accumulator + part.amountNumber, 0))
    const remaining = roundToCents(totals.total - sum)
    const lastIndex = parts.length - 1
    const partsWithSuggestion = parts.map((part, index) => ({
      ...part,
      suggestedAmount:
        index === lastIndex
          ? roundToCents(totals.total - (sum - part.amountNumber))
          : 0,
    }))
    const allValid =
      parts.length >= 2 &&
      parts.every(
        (part) =>
          part.method && part.method !== 'COMBINADO' && part.validAmount,
      ) &&
      remaining === 0

    return { parts: partsWithSuggestion, sum, remaining, allValid }
  }, [comboParts, totals.total])

  const paymentReady =
    paymentMethod === 'EFECTIVO'
      ? cashPreview.valid
      : paymentMethod === 'COMBINADO'
        ? comboPreview.allValid
        : paymentMethod !== ''

  const canSave =
    lines.length > 0 && !totals.hasErrors && paymentReady && !saving

  const activeProducts = useMemo(
    () => products.filter((product) => product.active),
    [products],
  )

  const filteredProducts = useMemo(() => {
    const term = productSearch.trim().toLowerCase()
    const code = normalizeEan13Code(productSearch)
    return activeProducts.filter(
      (product) =>
        product.name.toLowerCase().includes(term) ||
        String(product.ean13Code ?? '').includes(code),
    )
  }, [activeProducts, productSearch])

  function changePaymentMethod(method) {
    if (method === paymentMethod) return
    setError('')
    setPaymentMethod(method)
    if (method === 'EFECTIVO') {
      setCashReceived('')
    } else if (method === 'COMBINADO') {
      setComboParts(createComboParts())
    }
  }

  function addProductToEdit(product) {
    if (!product || !product.active) return

    const currentStock = Number(product.currentStock) || 0
    const existing = lines.find((line) => line.productId === product.id)
    const originalQuantity = originalQuantities.get(product.id) ?? 0
    const maxStock = currentStock + originalQuantity
    const nextQuantity = (existing?.quantity ?? 0) + 1

    if (nextQuantity > maxStock) {
      setError(
        `Stock insuficiente para "${product.name}" (máximo ${maxStock} para esta venta).`,
      )
      return
    }

    setError('')
    if (!existing) {
      if (currentStock <= 0) {
        setError(`"${product.name}" no tiene stock disponible.`)
        return
      }
      setLines((previous) => [
        ...previous,
        {
          ...createCartLine(product),
          stock: maxStock,
          originalQuantity,
        },
      ])
      return
    }

    setLines((previous) =>
      previous.map((line) =>
        line.productId === product.id
          ? {
              ...line,
              name: product.name,
              ean13Code: product.ean13Code ?? '',
              unitPrice: Number(product.salePrice) || 0,
              stock: maxStock,
              quantity: nextQuantity,
            }
          : line,
      ),
    )
  }

  function removeLine(productId) {
    setError('')
    setLines((previous) => previous.filter((line) => line.productId !== productId))
  }

  function updateLineQuantity(productId, rawValue) {
    const line = lines.find((candidate) => candidate.productId === productId)
    if (!line) return

    const nextQuantity = Number(rawValue)
    if (!Number.isInteger(nextQuantity) || nextQuantity < 1) return
    if (nextQuantity > line.stock) {
      setError(`Stock insuficiente para "${line.name}" (máximo ${line.stock}).`)
      return
    }

    setError('')
    setLines((previous) =>
      previous.map((candidate) =>
        candidate.productId === productId
          ? { ...candidate, quantity: nextQuantity }
          : candidate,
      ),
    )
  }

  function updateLineBonification(productId, field, value) {
    if (field === 'bonificationType' && value !== 'NONE') {
      setPendingDiscountFocus(productId)
    }
    setLines((previous) =>
      previous.map((line) => {
        if (line.productId !== productId) return line
        if (field === 'bonificationType') {
          return { ...line, bonificationType: value, bonificationValue: '' }
        }
        return { ...line, [field]: value }
      }),
    )
  }

  function updateComboPart(key, field, value) {
    setComboParts((previous) =>
      previous.map((part) => (part.key === key ? { ...part, [field]: value } : part)),
    )
  }

  function addComboPart() {
    setComboParts((previous) => [
      ...previous,
      { key: newKey(), method: 'EFECTIVO', amount: '' },
    ])
  }

  function removeComboPart(key) {
    setComboParts((previous) =>
      previous.length <= 2 ? previous : previous.filter((part) => part.key !== key),
    )
  }

  function applyComboRemainder(key) {
    const target = comboPreview.parts.find((part) => part.key === key)
    if (!target || target.suggestedAmount <= 0) return
    updateComboPart(key, 'amount', String(target.suggestedAmount))
  }

  async function handleSubmit(event) {
    event.preventDefault()
    if (saving) return
    if (lines.length === 0) {
      setError('Agregá al menos un producto a la venta.')
      return
    }
    if (totals.hasErrors) {
      setError('Corregí los descuentos marcados antes de guardar.')
      return
    }
    if (!paymentReady) {
      setError('Completá o corregí el medio de pago antes de guardar.')
      return
    }

    let paymentDetail = null
    if (paymentMethod === 'EFECTIVO') {
      const receivedText = String(cashReceived ?? '').trim()
      paymentDetail =
        receivedText === '' ? {} : { received: Number(receivedText) }
    } else if (paymentMethod === 'COMBINADO') {
      paymentDetail = {
        parts: comboParts.map((part) => ({
          method: part.method,
          amount: Number(part.amount),
        })),
      }
    }

    setSaving(true)
    setError('')
    try {
      const updated = await updateCashSale(sale.id, {
        items: buildItemsPayload(lines),
        paymentMethod,
        paymentDetail,
      })
      onSaved(updated)
    } catch (err) {
      setError(`No se pudo modificar la venta: ${err.message}`)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 print:hidden"
      role="dialog"
      aria-modal="true"
    >
      <form
        onSubmit={handleSubmit}
        className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl bg-white shadow-xl"
      >
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Modificar venta #{sale.id}
            </h2>
            <p className="text-xs text-slate-500">
              Cambiá productos, cantidades, descuentos y medio de pago. El stock se ajusta
              por la diferencia en EspoCRM.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="cursor-pointer rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-600 transition enabled:hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-60"
          >
            Cerrar
          </button>
        </div>

        <div className="space-y-4 overflow-y-auto px-5 py-4">
          {error && (
            <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">
              {error}
            </p>
          )}

          <section>
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-700">Ítems de la venta</h3>
              <span className="text-xs text-slate-500">
                {lines.length} {lines.length === 1 ? 'producto' : 'productos'}
              </span>
            </div>

            {calculatedLines.length === 0 ? (
              <p className="mt-2 rounded-lg border border-dashed border-slate-300 px-3 py-4 text-center text-sm text-slate-500">
                La venta no tiene ítems. Agregá al menos un producto para guardar.
              </p>
            ) : (
              <ul className="mt-2 space-y-3">
                {calculatedLines.map((line) => (
                  <li
                    key={line.productId}
                    className="rounded-lg border border-slate-200 p-3"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-slate-900">
                          {line.name}
                        </p>
                        <p className="text-xs text-slate-500">
                          {formatCurrency(line.unitPrice)} c/u · EAN{' '}
                          {line.ean13Code || '—'} · Máx. {line.stock}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => removeLine(line.productId)}
                        disabled={saving}
                        className="cursor-pointer rounded-md px-2 py-1 text-xs font-medium text-rose-600 transition enabled:hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        Quitar
                      </button>
                    </div>

                    <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() =>
                            updateLineQuantity(line.productId, line.quantity - 1)
                          }
                          disabled={saving || line.quantity <= 1}
                          aria-label={`Restar ${line.name}`}
                          className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-slate-300 bg-white text-base font-medium text-slate-600 transition enabled:hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          −
                        </button>
                        <input
                          type="number"
                          min="1"
                          max={line.stock}
                          step="1"
                          value={line.quantity}
                          onChange={(event) =>
                            updateLineQuantity(line.productId, event.target.value)
                          }
                          onFocus={(event) => event.target.select()}
                          disabled={saving}
                          aria-label={`Cantidad de ${line.name}`}
                          className="w-16 rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-center text-sm text-slate-800 outline-none transition focus:border-violet-500 focus:ring-2 focus:ring-violet-200 disabled:cursor-not-allowed disabled:bg-slate-50"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            updateLineQuantity(line.productId, line.quantity + 1)
                          }
                          disabled={saving || line.quantity >= line.stock}
                          aria-label={`Sumar ${line.name}`}
                          className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-slate-300 bg-white text-base font-medium text-slate-600 transition enabled:hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          +
                        </button>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <label
                          htmlFor={`edit-bonif-type-${line.productId}`}
                          className="sr-only"
                        >
                          Descuento para {line.name}
                        </label>
                        <select
                          id={`edit-bonif-type-${line.productId}`}
                          value={line.bonificationType}
                          onChange={(event) =>
                            updateLineBonification(
                              line.productId,
                              'bonificationType',
                              event.target.value,
                            )
                          }
                          disabled={saving}
                          className="rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-700 outline-none transition focus:border-violet-500 focus:ring-2 focus:ring-violet-200 disabled:cursor-not-allowed disabled:bg-slate-50"
                        >
                          <option value="NONE">Sin descuento</option>
                          <option value="MONTO">Monto $</option>
                          <option value="PORCENTAJE">Porcentaje %</option>
                        </select>

                        {line.bonificationType !== 'NONE' && (
                          <>
                            <label
                              htmlFor={`edit-bonif-value-${line.productId}`}
                              className="sr-only"
                            >
                              Valor de descuento para {line.name}
                            </label>
                            <input
                              ref={(node) => {
                                if (node) {
                                  discountInputRefs.current.set(line.productId, node)
                                } else {
                                  discountInputRefs.current.delete(line.productId)
                                }
                              }}
                              id={`edit-bonif-value-${line.productId}`}
                              type="number"
                              min="0"
                              max={
                                line.bonificationType === 'PORCENTAJE'
                                  ? 100
                                  : undefined
                              }
                              step={line.bonificationType === 'PORCENTAJE' ? 1 : '0.01'}
                              value={line.bonificationValue}
                              onChange={(event) =>
                                updateLineBonification(
                                  line.productId,
                                  'bonificationValue',
                                  event.target.value,
                                )
                              }
                              disabled={saving}
                              placeholder={
                                line.bonificationType === 'PORCENTAJE' ? '30' : '0.00'
                              }
                              className="w-24 rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-700 outline-none transition focus:border-violet-500 focus:ring-2 focus:ring-violet-200 disabled:cursor-not-allowed disabled:bg-slate-50"
                            />
                            <span className="text-xs text-slate-500">
                              {line.bonificationType === 'PORCENTAJE' ? '%' : '$'}
                            </span>
                          </>
                        )}
                      </div>
                    </div>

                    {line.error && (
                      <p className="mt-2 text-xs text-rose-600">{line.error}</p>
                    )}

                    <div className="mt-2 flex items-center justify-between border-t border-slate-100 pt-2 text-xs">
                      <span className="text-slate-500">
                        Bruto {formatCurrency(line.gross)}
                        {line.discount > 0
                          ? ` · Descuento −${formatCurrency(line.discount)}`
                          : ''}
                      </span>
                      <span className="text-sm font-semibold text-slate-900">
                        {formatCurrency(line.subtotal)}
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="rounded-lg border border-slate-200 bg-slate-50 p-3">
            <label
              htmlFor="edit-product-search"
              className="text-sm font-medium text-slate-700"
            >
              Agregar producto
            </label>
            <input
              id="edit-product-search"
              type="text"
              value={productSearch}
              onChange={(event) => setProductSearch(event.target.value)}
              disabled={saving}
              placeholder="Buscar por nombre o EAN-13"
              autoComplete="off"
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 outline-none transition focus:border-violet-500 focus:ring-2 focus:ring-violet-200 disabled:cursor-not-allowed disabled:bg-slate-50"
            />

            {filteredProducts.length === 0 ? (
              <p className="mt-2 rounded-lg border border-slate-200 bg-white px-3 py-4 text-center text-xs text-slate-500">
                No hay productos activos con esa búsqueda.
              </p>
            ) : (
              <div className="mt-2 grid max-h-44 gap-2 overflow-y-auto pr-1 sm:grid-cols-2">
                {filteredProducts.map((product) => {
                  const stock = Number(product.currentStock) || 0
                  const existing = lines.find((line) => line.productId === product.id)
                  const maxStock = stock + (originalQuantities.get(product.id) ?? 0)
                  const unavailable = (existing?.quantity ?? 0) >= maxStock
                  return (
                    <button
                      key={product.id}
                      type="button"
                      onClick={() => addProductToEdit(product)}
                      disabled={saving || unavailable}
                      className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-left text-sm transition enabled:hover:border-violet-400 enabled:hover:bg-violet-50 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <span className="min-w-0">
                        <span className="block truncate font-medium text-slate-800">
                          {product.name}
                        </span>
                        <span className="block text-xs text-slate-500">
                          EAN {product.ean13Code} · Stock {stock}
                        </span>
                      </span>
                      <span className="shrink-0 text-xs font-semibold text-violet-700">
                        {formatCurrency(product.salePrice)}
                      </span>
                    </button>
                  )
                })}
              </div>
            )}
          </section>

          <section className="space-y-1 border-t border-slate-200 pt-3 text-sm">
            <div className="flex justify-between text-slate-500">
              <span>Subtotal bruto</span>
              <span>{formatCurrency(totals.gross)}</span>
            </div>
            <div className="flex justify-between text-slate-500">
              <span>Descuentos</span>
              <span>−{formatCurrency(totals.bonification)}</span>
            </div>
            <div className="flex justify-between text-base font-semibold text-slate-900">
              <span>Total</span>
              <span>{formatCurrency(totals.total)}</span>
            </div>
          </section>

          <section>
            <h3 className="text-sm font-semibold text-slate-700">Medio de pago</h3>
            <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3">
              {PAYMENT_METHODS.map((method) => {
                const active = paymentMethod === method
                return (
                  <button
                    key={method}
                    type="button"
                    onClick={() => changePaymentMethod(method)}
                    disabled={saving}
                    className={`cursor-pointer rounded-lg border px-3 py-2 text-sm font-medium transition disabled:cursor-not-allowed disabled:opacity-60 ${
                      active
                        ? 'border-violet-500 bg-violet-50 text-violet-700'
                        : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    {PAYMENT_LABELS[method]}
                  </button>
                )
              })}
            </div>

            {paymentMethod === 'EFECTIVO' && (
              <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
                <label
                  htmlFor="edit-cash-received"
                  className="text-xs font-medium text-slate-600"
                >
                  Monto recibido (vacío = pago exacto)
                </label>
                <input
                  id="edit-cash-received"
                  type="number"
                  min="0"
                  step="0.01"
                  value={cashReceived}
                  onChange={(event) => setCashReceived(event.target.value)}
                  disabled={saving}
                  placeholder={String(totals.total)}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 outline-none transition focus:border-violet-500 focus:ring-2 focus:ring-violet-200 disabled:cursor-not-allowed disabled:bg-slate-50"
                />
                <div className="mt-2 flex items-center justify-between gap-2 text-sm">
                  <span className={cashPreview.valid ? 'text-slate-500' : 'text-rose-600'}>
                    {cashPreview.valid ? 'Vuelto' : cashPreview.error}
                  </span>
                  <span
                    className={`font-semibold ${
                      cashPreview.valid ? 'text-emerald-700' : 'text-rose-600'
                    }`}
                  >
                    {cashPreview.valid ? formatCurrency(cashPreview.change) : '—'}
                  </span>
                </div>
              </div>
            )}

            {paymentMethod === 'COMBINADO' && (
              <div className="mt-3 space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-medium text-slate-600">
                    Partes del pago combinado
                  </p>
                  <button
                    type="button"
                    onClick={addComboPart}
                    disabled={saving}
                    className="cursor-pointer rounded-md border border-slate-300 bg-white px-2 py-1 text-xs font-medium text-slate-600 transition enabled:hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    + Parte
                  </button>
                </div>

                {comboPreview.parts.map((part) => (
                  <div key={part.key} className="flex flex-wrap items-center gap-2">
                    <select
                      value={part.method}
                      onChange={(event) =>
                        updateComboPart(part.key, 'method', event.target.value)
                      }
                      disabled={saving}
                      aria-label="Medio de pago de la parte"
                      className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-700 outline-none transition focus:border-violet-500 focus:ring-2 focus:ring-violet-200 disabled:cursor-not-allowed disabled:bg-slate-50"
                    >
                      {NON_COMBO_METHODS.map((method) => (
                        <option key={method} value={method}>
                          {PAYMENT_LABELS[method]}
                        </option>
                      ))}
                    </select>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={part.amount}
                      onChange={(event) =>
                        updateComboPart(part.key, 'amount', event.target.value)
                      }
                      disabled={saving}
                      placeholder="Monto"
                      aria-label="Monto de la parte"
                      className="w-28 rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-700 outline-none transition focus:border-violet-500 focus:ring-2 focus:ring-violet-200 disabled:cursor-not-allowed disabled:bg-slate-50"
                    />
                    {part.suggestedAmount > 0 &&
                      part.suggestedAmount !== part.amountNumber && (
                        <button
                          type="button"
                          onClick={() => applyComboRemainder(part.key)}
                          disabled={saving}
                          title={`Completar con el resto del total (${formatCurrency(part.suggestedAmount)})`}
                          className="cursor-pointer rounded-md border border-violet-200 bg-violet-50 px-2 py-1 text-xs font-medium text-violet-700 transition enabled:hover:bg-violet-100 disabled:cursor-not-allowed disabled:opacity-60"
                        >
                          Usar resto: {formatCurrency(part.suggestedAmount)}
                        </button>
                      )}
                    <button
                      type="button"
                      onClick={() => removeComboPart(part.key)}
                      disabled={saving || comboParts.length <= 2}
                      className="cursor-pointer rounded-md px-2 py-1 text-xs font-medium text-rose-600 transition enabled:hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      Quitar
                    </button>
                  </div>
                ))}

                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="text-slate-500">
                    Suma partes: {formatCurrency(comboPreview.sum)}
                  </span>
                  <span
                    className={
                      comboPreview.remaining === 0
                        ? 'font-medium text-emerald-700'
                        : 'font-medium text-amber-700'
                    }
                  >
                    {comboPreview.remaining === 0
                      ? 'Completo'
                      : comboPreview.remaining > 0
                        ? `Faltan ${formatCurrency(comboPreview.remaining)}`
                        : `Excede ${formatCurrency(Math.abs(comboPreview.remaining))}`}
                  </span>
                </div>
              </div>
            )}

            {paymentMethod === '' && (
              <p className="mt-2 text-xs text-slate-500">
                Elegí un medio de pago para poder guardar.
              </p>
            )}
          </section>
        </div>

        <div className="flex flex-wrap justify-end gap-2 border-t border-slate-200 px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="cursor-pointer rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-600 transition enabled:hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-60"
          >
            Cancelar
          </button>
          <button
            type="submit"
            disabled={!canSave}
            className="cursor-pointer rounded-lg bg-violet-600 px-4 py-2 text-sm font-medium text-white transition enabled:hover:bg-violet-700 disabled:cursor-not-allowed disabled:bg-violet-300"
          >
            {saving
              ? 'Guardando…'
              : `Guardar cambios · ${formatCurrency(totals.total)}`}
          </button>
        </div>
      </form>
    </div>
  )
}

function CashRegisterView() {
  const { user } = useAuth()
  const [products, setProducts] = useState([])
  const [shift, setShift] = useState(null)
  const [closedShift, setClosedShift] = useState(null)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState('')
  const { notify } = useNotifications()

  const [cashierName, setCashierName] = useState(
    () => user?.preferences?.cashierName ?? user?.name ?? '',
  )
  const [initialAmount, setInitialAmount] = useState('')
  const [lastRealAmount, setLastRealAmount] = useState('')
  const [openingShift, setOpeningShift] = useState(false)

  const [search, setSearch] = useState('')
  const [cart, setCart] = useState([])
  const searchInputRef = useRef(null)
  const discountInputRefs = useRef(new Map())
  const [pendingDiscountFocus, setPendingDiscountFocus] = useState(null)

  const [paymentMethod, setPaymentMethod] = useState('')
  const [cashReceived, setCashReceived] = useState('')
  const [comboParts, setComboParts] = useState(createComboParts)
  const [submittingSale, setSubmittingSale] = useState(false)

  const [receipt, setReceipt] = useState(null)
  const [receiptLoadingId, setReceiptLoadingId] = useState(null)
  const [editingSale, setEditingSale] = useState(null)
  const [editLoadingId, setEditLoadingId] = useState(null)
  const [saleToVoid, setSaleToVoid] = useState(null)
  const [voidingSale, setVoidingSale] = useState(false)
  const [saleToReactivate, setSaleToReactivate] = useState(null)
  const [reactivatingSale, setReactivatingSale] = useState(false)

  const [closeOpen, setCloseOpen] = useState(false)
  const [finalRealAmount, setFinalRealAmount] = useState('')
  const [closingShift, setClosingShift] = useState(false)

  const loadCurrentShiftDetail = useCallback(async () => {
    const current = await getCurrentCashShift()
    if (!current) return null
    return getCashShift(current.id)
  }, [])

  const fetchCashState = useCallback(async () => {
    const [productItems, currentShiftDetail] = await Promise.all([
      listProducts(),
      loadCurrentShiftDetail(),
    ])
    return { productItems, currentShiftDetail }
  }, [loadCurrentShiftDetail])

  useEffect(() => {
    let active = true

    async function loadInitialState() {
      const { productItems, currentShiftDetail } = await fetchCashState()
      if (!active) return
      setProducts(productItems)
      setShift(currentShiftDetail)

      if (currentShiftDetail) return
      try {
        const shiftItems = await listCashShifts()
        if (!active) return
        const lastClosed = shiftItems.find((item) => item.status === 'CERRADO')
        if (lastClosed?.realFinalAmount !== null && lastClosed?.realFinalAmount !== undefined) {
          const lastReal = String(lastClosed.realFinalAmount)
          setInitialAmount(lastReal)
          setLastRealAmount(lastReal)
        }
      } catch {
        // Si falla el historial, la apertura sigue funcionando con el campo vacío.
      }
    }

    loadInitialState()
      .catch((err) => {
        if (active) setError(`No se pudo cargar la caja: ${err.message}`)
      })
      .finally(() => {
        if (active) setLoading(false)
      })

    return () => {
      active = false
    }
  }, [fetchCashState])

  const shiftId = shift?.id ?? null

  useEffect(() => {
    if (shiftId !== null && !receipt) {
      searchInputRef.current?.focus({ preventScroll: true })
    }
  }, [shiftId, receipt])

  useEffect(() => {
    if (!pendingDiscountFocus) return
    const input = discountInputRefs.current.get(pendingDiscountFocus)
    if (!input) return
    input.focus({ preventScroll: true })
    input.select()
    setPendingDiscountFocus(null)
  }, [pendingDiscountFocus, cart])

  const activeProducts = useMemo(
    () => products.filter((product) => product.active),
    [products],
  )

  const filteredProducts = useMemo(() => {
    const term = search.trim().toLowerCase()
    if (term === '') return activeProducts

    const code = normalizeEan13Code(search)
    return activeProducts.filter(
      (product) =>
        product.name.toLowerCase().includes(term) ||
        String(product.ean13Code ?? '').includes(code),
    )
  }, [activeProducts, search])

  const suggestedProducts = useMemo(
    () => (search.trim() === '' ? [] : filteredProducts.slice(0, 6)),
    [filteredProducts, search],
  )

  const cartQuantityById = useMemo(
    () => new Map(cart.map((item) => [item.productId, item.quantity])),
    [cart],
  )

  const calculatedCart = useMemo(
    () =>
      cart.map((item) => ({
        ...item,
        ...calculateLinePreview(item),
      })),
    [cart],
  )

  const totals = useMemo(() => {
    let gross = 0
    let bonification = 0
    let total = 0
    let hasErrors = false

    for (const line of calculatedCart) {
      gross += line.gross
      bonification += line.discount
      total += line.subtotal
      if (line.error) hasErrors = true
    }

    return {
      gross: roundToCents(gross),
      bonification: roundToCents(bonification),
      total: roundToCents(total),
      hasErrors,
    }
  }, [calculatedCart])

  const cashPreview = useMemo(() => {
    const text = String(cashReceived ?? '').trim()
    if (text === '') {
      return { received: totals.total, change: 0, valid: true, error: '' }
    }

    const received = Number(text)
    if (!Number.isFinite(received) || received < 0) {
      return { received: 0, change: 0, valid: false, error: 'Ingresá un monto válido.' }
    }

    const change = roundToCents(received - totals.total)
    if (change < 0) {
      return {
        received: roundToCents(received),
        change: 0,
        valid: false,
        error: `Faltan ${formatCurrency(Math.abs(change))}.`,
      }
    }

    return { received: roundToCents(received), change, valid: true, error: '' }
  }, [cashReceived, totals.total])

  const comboPreview = useMemo(() => {
    const parts = comboParts.map((part) => {
      const text = String(part.amount ?? '').trim()
      const amount = text === '' ? 0 : Number(text)
      const validAmount = Number.isFinite(amount) && amount > 0
      return {
        ...part,
        amountNumber: Number.isFinite(amount) ? roundToCents(amount) : 0,
        validAmount,
      }
    })

    const sum = roundToCents(parts.reduce((accumulator, part) => accumulator + part.amountNumber, 0))
    const remaining = roundToCents(totals.total - sum)
    const lastIndex = parts.length - 1
    const partsWithSuggestion = parts.map((part, index) => ({
      ...part,
      suggestedAmount:
        index === lastIndex
          ? roundToCents(totals.total - (sum - part.amountNumber))
          : 0,
    }))
    const allValid =
      parts.length >= 2 &&
      parts.every(
        (part) =>
          part.method && part.method !== 'COMBINADO' && part.validAmount,
      ) &&
      remaining === 0

    return { parts: partsWithSuggestion, sum, remaining, allValid }
  }, [comboParts, totals.total])

  const paymentReady =
    paymentMethod === 'EFECTIVO'
      ? cashPreview.valid
      : paymentMethod === 'COMBINADO'
        ? comboPreview.allValid
        : paymentMethod !== ''

  const canSubmitSale =
    cart.length > 0 && !totals.hasErrors && paymentReady && !submittingSale

  const theoreticalClose = useMemo(
    () =>
      shift
        ? roundToCents(
            (Number(shift.initialAmount) || 0) +
              (Number(shift.summary?.cashTotal) || 0),
          )
        : 0,
    [shift],
  )

  const closePreview = useMemo(() => {
    const text = String(finalRealAmount ?? '').trim()
    if (text === '') return { real: null, difference: null, valid: false }

    const parsed = Number(text)
    if (!Number.isFinite(parsed) || parsed < 0) {
      return { real: null, difference: null, valid: false }
    }

    const real = roundToCents(parsed)
    return {
      real,
      difference: roundToCents(real - theoreticalClose),
      valid: true,
    }
  }, [finalRealAmount, theoreticalClose])

  const shiftSales = shift?.sales ?? []

  function resetSaleForm() {
    setCart([])
    setSearch('')
    setPaymentMethod('')
    setCashReceived('')
    setComboParts(createComboParts())
  }

  function focusSearch() {
    searchInputRef.current?.focus({ preventScroll: true })
  }

  function addProductToCart(product) {
    if (!product || !product.active) return

    const stock = Number(product.currentStock) || 0
    if (stock <= 0) {
      setError(`"${product.name}" no tiene stock disponible.`)
      return
    }

    const existingQuantity =
      cart.find((item) => item.productId === product.id)?.quantity ?? 0
    if (existingQuantity + 1 > stock) {
      setError(
        `Stock insuficiente para "${product.name}" (disponible ${stock}, en carrito ${existingQuantity}).`,
      )
      return
    }

    setError('')
    setCart((previous) => {
      const existing = previous.find((item) => item.productId === product.id)
      if (!existing) {
        return [...previous, createCartLine(product)]
      }
      return previous.map((item) =>
        item.productId === product.id
          ? { ...item, quantity: item.quantity + 1, stock }
          : item,
      )
    })
    focusSearch()
  }

  async function handleSearchSubmit(event) {
    event.preventDefault()
    const raw = search.trim()
    if (raw === '') return

    setError('')
    const code = normalizeEan13Code(raw)
    let product = null

    if (isValidEan13(code)) {
      product =
        activeProducts.find(
          (item) => normalizeEan13Code(item.ean13Code) === code,
        ) ?? null

      if (!product) {
        try {
          const fetched = await getProductByEan(code)
          product = fetched
          if (fetched) {
            setProducts((previous) =>
              previous.some((item) => item.id === fetched.id)
                ? previous
                : [...previous, fetched],
            )
          }
        } catch (err) {
          setError(`No se encontró un producto activo con EAN ${code}: ${err.message}`)
          return
        }
      }
    }

    if (!product) {
      const term = raw.toLowerCase()
      const textMatches = activeProducts.filter(
        (item) =>
          item.name.toLowerCase().includes(term) ||
          String(item.ean13Code ?? '').includes(code),
      )
      if (textMatches.length === 1) {
        product = textMatches[0]
      } else {
        product =
          activeProducts.find((item) => item.name.toLowerCase() === term) ?? null
      }
    }

    if (!product) {
      if (/^\d{13}$/.test(code) && !isValidEan13(code)) {
        setError('Código EAN-13 inválido. Revisá los 13 dígitos.')
      } else if (/^\d{8,}$/.test(code)) {
        setError(`No se encontró un producto con el código ${code}.`)
      } else if (filteredProducts.length === 0) {
        setError(`No se encontró "${raw}" en el catálogo.`)
      } else {
        setError('Elegí un producto de la lista para agregarlo.')
      }
      return
    }

    addProductToCart(product)
  }

  function updateCartQuantity(productId, delta) {
    const item = cart.find((line) => line.productId === productId)
    if (!item) return

    const nextQuantity = item.quantity + delta
    if (nextQuantity <= 0) {
      removeCartItem(productId)
      return
    }

    const product = products.find((candidate) => candidate.id === productId)
    const maxStock = product ? Number(product.currentStock) || 0 : item.stock
    if (nextQuantity > maxStock) {
      setError(`Stock insuficiente para "${item.name}" (disponible ${maxStock}).`)
      return
    }

    setError('')
    setCart((previous) =>
      previous.map((line) =>
        line.productId === productId
          ? { ...line, quantity: nextQuantity, stock: maxStock }
          : line,
      ),
    )
  }

  function removeCartItem(productId) {
    setCart((previous) =>
      previous.filter((item) => item.productId !== productId),
    )
  }

  function updateCartBonification(productId, field, value) {
    if (field === 'bonificationType' && value !== 'NONE') {
      setPendingDiscountFocus(productId)
    }
    setCart((previous) =>
      previous.map((item) => {
        if (item.productId !== productId) return item
        if (field === 'bonificationType') {
          return { ...item, bonificationType: value, bonificationValue: '' }
        }
        return { ...item, [field]: value }
      }),
    )
  }

  function updateComboPart(key, field, value) {
    setComboParts((previous) =>
      previous.map((part) => (part.key === key ? { ...part, [field]: value } : part)),
    )
  }

  function addComboPart() {
    setComboParts((previous) => [
      ...previous,
      { key: newKey(), method: 'EFECTIVO', amount: '' },
    ])
  }

  function removeComboPart(key) {
    setComboParts((previous) =>
      previous.length <= 2 ? previous : previous.filter((part) => part.key !== key),
    )
  }

  function applyComboRemainder(key) {
    const target = comboPreview.parts.find((part) => part.key === key)
    if (!target || target.suggestedAmount <= 0) return
    updateComboPart(key, 'amount', String(target.suggestedAmount))
  }

  async function handleRefresh() {
    if (refreshing) return
    setRefreshing(true)
    setError('')
    try {
      const { productItems, currentShiftDetail } = await fetchCashState()
      setProducts(productItems)
      setShift(currentShiftDetail)
    } catch (err) {
      setError(`No se pudo actualizar la caja: ${err.message}`)
    } finally {
      setRefreshing(false)
    }
  }

  async function handleOpenShift(event) {
    event.preventDefault()
    if (openingShift) return

    setError('')
    const name = cashierName.trim()
    if (name === '') {
      setError('Ingresá el nombre del cajero para abrir la caja.')
      return
    }

    const amountText = String(initialAmount ?? '').trim()
    const amount = amountText === '' ? 0 : Number(amountText)
    if (!Number.isFinite(amount) || amount < 0) {
      setError('El monto inicial debe ser un número mayor o igual a 0.')
      return
    }

    setOpeningShift(true)
    try {
      const created = await openCashShift({
        cashierName: name,
        initialAmount: roundToCents(amount),
      })
      const detail = await getCashShift(created.id)
      setShift(detail)
      setClosedShift(null)
      setInitialAmount('')
      notify({
        type: 'success',
        title: 'Caja abierta',
        message: `Turno #${created.id} abierto por ${created.cashierName} con ${formatCurrency(created.initialAmount)} iniciales.`,
      })
    } catch (err) {
      setError(`No se pudo abrir la caja: ${err.message}`)
    } finally {
      setOpeningShift(false)
    }
  }

  async function handleSubmitSale() {
    if (submittingSale) return

    setError('')

    if (cart.length === 0) {
      setError('Agregá al menos un producto al carrito.')
      return
    }
    if (totals.hasErrors) {
      setError('Corregí los descuentos marcados antes de cobrar.')
      return
    }
    if (!paymentMethod) {
      setError('Elegí un medio de pago.')
      return
    }

    let paymentDetail = null
    if (paymentMethod === 'EFECTIVO') {
      if (!cashPreview.valid) {
        setError(cashPreview.error || 'El monto recibido es inválido.')
        return
      }
      paymentDetail = { received: cashPreview.received }
    } else if (paymentMethod === 'COMBINADO') {
      if (!comboPreview.allValid) {
        if (comboPreview.remaining > 0) {
          setError(`Faltan ${formatCurrency(comboPreview.remaining)} para completar el pago combinado.`)
        } else if (comboPreview.remaining < 0) {
          setError(`El pago combinado excede el total en ${formatCurrency(Math.abs(comboPreview.remaining))}.`)
        } else {
          setError('El pago combinado requiere al menos dos partes con monto mayor a 0.')
        }
        return
      }
      paymentDetail = {
        parts: comboPreview.parts.map((part) => ({
          method: part.method,
          amount: part.amountNumber,
        })),
      }
    }

    setSubmittingSale(true)
    try {
      const sale = await createCashSale({
        shiftId: shift.id,
        items: buildItemsPayload(cart),
        paymentMethod,
        paymentDetail,
      })

      setReceipt({ ...sale, cashierName: shift.cashierName })
      resetSaleForm()
      notify({
        type: 'success',
        title: 'Venta registrada',
        message: `Venta #${sale.id} registrada por ${formatCurrency(sale.total)}.`,
      })

      try {
        const { productItems, currentShiftDetail } = await fetchCashState()
        setProducts(productItems)
        setShift(currentShiftDetail)
      } catch (refreshErr) {
        setError(
          `La venta se registró, pero no se pudo refrescar el estado: ${refreshErr.message}`,
        )
      }
    } catch (err) {
      setError(`No se pudo registrar la venta: ${err.message}`)
    } finally {
      setSubmittingSale(false)
    }
  }

  function openCloseModal() {
    setError('')
    setFinalRealAmount('')
    setCloseOpen(true)
  }

  function closeCloseModal() {
    if (closingShift) return
    setCloseOpen(false)
    setError('')
  }

  async function handleCloseShift(event) {
    event.preventDefault()
    if (closingShift || !closePreview.valid) return

    setError('')
    setClosingShift(true)
    try {
      const closed = await closeCashShift(shift.id, closePreview.real)
      setClosedShift(closed)
      setShift(null)
      if (closed.realFinalAmount !== null && closed.realFinalAmount !== undefined) {
        const lastReal = String(closed.realFinalAmount)
        setInitialAmount(lastReal)
        setLastRealAmount(lastReal)
      }
      setCloseOpen(false)
      resetSaleForm()
      notify({
        type: 'success',
        title: 'Caja cerrada',
        message: `Turno #${closed.id} cerrado. Teórico ${formatCurrency(closed.theoreticalFinalAmount)} · Real ${formatCurrency(closed.realFinalAmount)} · Diferencia ${formatCurrency(closed.difference)}.`,
      })
    } catch (err) {
      setError(`No se pudo cerrar la caja: ${err.message}`)
    } finally {
      setClosingShift(false)
    }
  }

  async function handleViewSale(id) {
    if (receiptLoadingId !== null) return
    setError('')
    setReceiptLoadingId(id)
    try {
      const sale = await getCashSale(id)
      setReceipt({ ...sale, cashierName: shift?.cashierName ?? null })
    } catch (err) {
      setError(`No se pudo cargar la venta #${id}: ${err.message}`)
    } finally {
      setReceiptLoadingId(null)
    }
  }

  function closeReceipt() {
    setReceipt(null)
  }

  async function handleEditSale(id) {
    if (editLoadingId !== null) return
    setError('')
    setEditLoadingId(id)
    try {
      const sale = await getCashSale(id)
      setEditingSale(sale)
    } catch (err) {
      setError(`No se pudo cargar la venta #${id}: ${err.message}`)
    } finally {
      setEditLoadingId(null)
    }
  }

  async function handleSaleUpdated(updated) {
    setEditingSale(null)
    setReceipt((previous) =>
      previous?.id === updated.id
        ? {
            ...updated,
            cashierName: previous.cashierName ?? shift?.cashierName ?? null,
          }
        : previous,
    )
    notify({
      type: 'success',
      title: 'Venta modificada',
      message: `Venta #${updated.id} modificada. Total actualizado: ${formatCurrency(updated.total)}.`,
    })

    try {
      const { productItems, currentShiftDetail } = await fetchCashState()
      setProducts(productItems)
      setShift(currentShiftDetail)
    } catch (refreshErr) {
      setError(
        `La venta se modificó, pero no se pudo refrescar el estado: ${refreshErr.message}`,
      )
    }
  }

  function requestVoid(sale) {
    setError('')
    setSaleToVoid(sale)
  }

  async function handleConfirmVoid() {
    const target = saleToVoid
    if (!target || voidingSale) return

    setVoidingSale(true)
    setError('')
    try {
      const voided = await voidCashSale(target.id)
      setSaleToVoid(null)
      if (receipt?.id === voided.id) {
        setReceipt({ ...voided, cashierName: receipt.cashierName ?? shift?.cashierName ?? null })
      }
      notify({
        type: 'success',
        title: 'Venta anulada',
        message: `Venta #${voided.id} anulada. El stock se restituyó en EspoCRM.`,
      })

      try {
        const { productItems, currentShiftDetail } = await fetchCashState()
        setProducts(productItems)
        setShift(currentShiftDetail)
      } catch (refreshErr) {
        setError(
          `La venta se anuló, pero no se pudo refrescar el estado: ${refreshErr.message}`,
        )
      }
    } catch (err) {
      setSaleToVoid(null)
      setError(`No se pudo anular la venta #${target.id}: ${err.message}`)
    } finally {
      setVoidingSale(false)
    }
  }

  function requestReactivate(sale) {
    setError('')
    setSaleToReactivate(sale)
  }

  async function handleConfirmReactivate() {
    const target = saleToReactivate
    if (!target || reactivatingSale) return

    setReactivatingSale(true)
    setError('')
    try {
      const reactivated = await reactivateCashSale(target.id)
      setSaleToReactivate(null)
      if (receipt?.id === reactivated.id) {
        setReceipt({
          ...reactivated,
          cashierName: receipt.cashierName ?? shift?.cashierName ?? null,
        })
      }
      notify({
        type: 'success',
        title: 'Venta reactivada',
        message: `Venta #${reactivated.id} reactivada. El stock se volvió a descontar en EspoCRM.`,
      })

      try {
        const { productItems, currentShiftDetail } = await fetchCashState()
        setProducts(productItems)
        setShift(currentShiftDetail)
      } catch (refreshErr) {
        setError(
          `La venta se reactivó, pero no se pudo refrescar el estado: ${refreshErr.message}`,
        )
      }
    } catch (err) {
      setSaleToReactivate(null)
      setError(`No se pudo reactivar la venta #${target.id}: ${err.message}`)
    } finally {
      setReactivatingSale(false)
    }
  }

  function handlePrintReceipt() {
    window.print()
  }

  return (
    <>
      <div className="space-y-6 print:hidden">
        {error && (
          <p className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
            {error}
          </p>
        )}

        {loading ? (
          <div className="rounded-xl border border-slate-200 bg-white px-4 py-10 text-center text-sm text-slate-500 shadow-sm">
            Cargando caja…
          </div>
        ) : !shift ? (
          <div className={closedShift ? 'grid gap-4 lg:grid-cols-2' : ''}>
            {closedShift && (
              <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
                <p className="text-xs font-semibold uppercase tracking-wide text-emerald-600">
                  Turno cerrado
                </p>
                <h2 className="mt-1 text-lg font-semibold text-slate-900">
                  Turno #{closedShift.id} · {closedShift.cashierName}
                </h2>
                <p className="mt-1 text-sm text-slate-500">
                  Cerrado {formatDateTime(closedShift.closedAt)}
                </p>

                <dl className="mt-4 grid grid-cols-3 gap-3 text-sm">
                  <div className="rounded-lg bg-slate-50 p-3">
                    <dt className="text-xs text-slate-500">Teórico</dt>
                    <dd className="mt-1 font-semibold text-slate-900">
                      {formatCurrency(closedShift.theoreticalFinalAmount)}
                    </dd>
                  </div>
                  <div className="rounded-lg bg-slate-50 p-3">
                    <dt className="text-xs text-slate-500">Real</dt>
                    <dd className="mt-1 font-semibold text-slate-900">
                      {formatCurrency(closedShift.realFinalAmount)}
                    </dd>
                  </div>
                  <div
                    className={`rounded-lg p-3 ${
                      closedShift.difference === 0
                        ? 'bg-emerald-50'
                        : closedShift.difference > 0
                          ? 'bg-amber-50'
                          : 'bg-rose-50'
                    }`}
                  >
                    <dt className="text-xs text-slate-500">Diferencia</dt>
                    <dd
                      className={`mt-1 font-semibold ${
                        closedShift.difference === 0
                          ? 'text-emerald-700'
                          : closedShift.difference > 0
                            ? 'text-amber-700'
                            : 'text-rose-700'
                      }`}
                    >
                      {formatCurrency(closedShift.difference)}
                    </dd>
                  </div>
                </dl>

                <p className="mt-3 text-xs text-slate-500">
                  Ventas completadas: {closedShift.summary?.salesCount ?? 0} · Total vendido:{' '}
                  {formatCurrency(closedShift.summary?.totalAmount ?? 0)}
                </p>
              </section>
            )}

            <section
              className={`rounded-xl border border-slate-200 bg-white p-5 shadow-sm ${
                closedShift ? '' : 'max-w-xl'
              }`}
            >
              <h2 className="text-lg font-semibold text-slate-900">Abrir turno de caja</h2>
              <p className="mt-1 text-sm text-slate-500">
                Ingresá el nombre del cajero y el efectivo inicial de la caja para empezar a
                vender. Solo puede haber un turno abierto a la vez.
              </p>

              <form
                onSubmit={handleOpenShift}
                className="mt-4 space-y-4"
              >
                <div>
                  <label
                    htmlFor="cashier-name"
                    className="text-sm font-medium text-slate-700"
                  >
                    Nombre del cajero
                  </label>
                  <input
                    id="cashier-name"
                    type="text"
                    value={cashierName}
                    onChange={(event) => setCashierName(event.target.value)}
                    maxLength={120}
                    placeholder="Ej. Valen"
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 outline-none transition focus:border-violet-500 focus:ring-2 focus:ring-violet-200"
                  />
                </div>

                <div>
                  <label
                    htmlFor="initial-amount"
                    className="text-sm font-medium text-slate-700"
                  >
                    Monto inicial en caja (opcional)
                  </label>
                  <input
                    id="initial-amount"
                    type="number"
                    min="0"
                    step="0.01"
                    value={initialAmount}
                    onChange={(event) => setInitialAmount(event.target.value)}
                    onFocus={() => setInitialAmount('')}
                    placeholder={lastRealAmount !== '' ? lastRealAmount : '0.00'}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 outline-none transition focus:border-violet-500 focus:ring-2 focus:ring-violet-200 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                  />
                </div>

                <button
                  type="submit"
                  disabled={openingShift}
                  className="cursor-pointer rounded-lg bg-violet-600 px-4 py-2 text-sm font-medium text-white transition enabled:hover:bg-violet-700 disabled:cursor-not-allowed disabled:bg-violet-300"
                >
                  {openingShift ? 'Abriendo caja…' : 'Abrir caja'}
                </button>
              </form>
            </section>
          </div>
        ) : (
          <>
            <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-lg font-semibold text-slate-900">
                      Turno #{shift.id} · {shift.cashierName}
                    </h2>
                    <span className="rounded-full border border-emerald-200 bg-emerald-100 px-2 py-0.5 text-xs font-medium text-emerald-700">
                      ABIERTO
                    </span>
                  </div>
                  <p className="mt-1 text-sm text-slate-500">
                    Abierto {formatDateTime(shift.openedAt)} · Inicial{' '}
                    {formatCurrency(shift.initialAmount)}
                  </p>
                </div>

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={handleRefresh}
                    disabled={refreshing || submittingSale || closingShift}
                    className="min-w-32 cursor-pointer rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-600 transition enabled:hover:bg-slate-100 disabled:cursor-not-allowed disabled:border-slate-200 disabled:bg-slate-50 disabled:text-slate-400"
                  >
                    {refreshing ? (
                      <>
                        <span
                          aria-hidden="true"
                          className="mx-auto block h-5 w-5 animate-spin rounded-full border-2 border-slate-300 border-t-slate-600"
                        />
                        <span className="sr-only">Actualizando…</span>
                      </>
                    ) : (
                      'Actualizar'
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={openCloseModal}
                    disabled={submittingSale || voidingSale}
                    className="cursor-pointer rounded-lg border border-rose-200 bg-rose-50 px-4 py-2 text-sm font-medium text-rose-700 transition enabled:hover:bg-rose-100 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    Cerrar caja
                  </button>
                </div>
              </div>

              <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                  <p className="text-xs text-slate-500">Ventas completadas</p>
                  <p className="mt-1 text-xl font-semibold text-slate-900">
                    {shift.summary?.salesCount ?? 0}
                  </p>
                  <p className="text-xs text-slate-500">
                    {shift.summary?.voidedCount ?? 0} anulada(s)
                  </p>
                </div>
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                  <p className="text-xs text-slate-500">Total vendido</p>
                  <p className="mt-1 text-xl font-semibold text-slate-900">
                    {formatCurrency(shift.summary?.totalAmount ?? 0)}
                  </p>
                </div>
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                  <p className="text-xs text-slate-500">Efectivo de ventas</p>
                  <p className="mt-1 text-xl font-semibold text-slate-900">
                    {formatCurrency(shift.summary?.cashTotal ?? 0)}
                  </p>
                </div>
                <div className="rounded-lg border border-violet-200 bg-violet-50 p-3">
                  <p className="text-xs text-violet-700">Teórico de cierre</p>
                  <p className="mt-1 text-xl font-semibold text-violet-800">
                    {formatCurrency(theoreticalClose)}
                  </p>
                  <p className="text-xs text-violet-600">Inicial + efectivo de ventas</p>
                </div>
              </div>
            </section>

            <div className="grid gap-4 xl:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
              <div className="space-y-4">
                <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                  <form onSubmit={handleSearchSubmit}>
                    <label
                      htmlFor="cash-search"
                      className="text-sm font-medium text-slate-700"
                    >
                      Buscar o escanear producto
                    </label>
                    <div className="mt-1 flex gap-2">
                      <input
                        ref={searchInputRef}
                        id="cash-search"
                        type="text"
                        value={search}
                        onChange={(event) => setSearch(event.target.value)}
                        placeholder="EAN-13 o nombre (ej. Trapiche)"
                        autoComplete="off"
                        className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 outline-none transition focus:border-violet-500 focus:ring-2 focus:ring-violet-200"
                      />
                      <button
                        type="submit"
                        className="cursor-pointer rounded-lg bg-violet-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-violet-700"
                      >
                        Agregar
                      </button>
                    </div>
                    <p className="mt-1 text-xs text-slate-500">
                      Escaneá con el lector (escribe y presiona Enter) o cargá el nombre/EAN a mano
                      y elegí un resultado. También podés tocar un producto del catálogo.
                    </p>
                  </form>

                  {suggestedProducts.length > 0 && (
                    <ul className="mt-3 space-y-1 rounded-lg border border-slate-200 bg-slate-50 p-2">
                      {suggestedProducts.map((product) => {
                        const stock = Number(product.currentStock) || 0
                        return (
                          <li key={product.id}>
                            <button
                              type="button"
                              onClick={() => addProductToCart(product)}
                              disabled={stock <= 0}
                              className="flex w-full items-center justify-between gap-3 rounded-md px-2 py-1.5 text-left text-sm transition enabled:hover:bg-white disabled:cursor-not-allowed disabled:opacity-50"
                            >
                              <span className="min-w-0">
                                <span className="block truncate font-medium text-slate-800">
                                  {product.name}
                                </span>
                                <span className="block text-xs text-slate-500">
                                  EAN {product.ean13Code} · Stock {stock}
                                </span>
                              </span>
                              <span className="shrink-0 font-semibold text-violet-700">
                                {formatCurrency(product.salePrice)}
                              </span>
                            </button>
                          </li>
                        )
                      })}
                    </ul>
                  )}

                  <div className="mt-4 flex items-center justify-between">
                    <h3 className="text-sm font-semibold text-slate-700">Catálogo</h3>
                    <span className="text-xs text-slate-500">
                      {filteredProducts.length}{' '}
                      {filteredProducts.length === 1 ? 'producto' : 'productos'}
                    </span>
                  </div>

                  {filteredProducts.length === 0 ? (
                    <p className="mt-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-6 text-center text-sm text-slate-500">
                      No hay productos activos para mostrar con esa búsqueda.
                    </p>
                  ) : (
                    <div className="mt-2 grid max-h-[430px] gap-2 overflow-y-auto pr-1 sm:grid-cols-2">
                      {filteredProducts.map((product) => {
                        const stock = Number(product.currentStock) || 0
                        const inCart = cartQuantityById.get(product.id) ?? 0
                        const unavailable = stock <= 0 || inCart >= stock
                        return (
                          <button
                            key={product.id}
                            type="button"
                            onClick={() => addProductToCart(product)}
                            disabled={unavailable}
                            className="flex flex-col justify-between rounded-lg border border-slate-200 bg-white p-3 text-left transition enabled:hover:border-violet-400 enabled:hover:bg-violet-50 disabled:cursor-not-allowed disabled:opacity-50"
                          >
                            <div>
                              <p className="line-clamp-2 text-sm font-medium text-slate-900">
                                {product.name}
                              </p>
                              <p className="mt-0.5 text-xs text-slate-500">
                                EAN {product.ean13Code}
                              </p>
                            </div>
                            <div className="mt-2 flex items-end justify-between gap-2">
                              <span className="text-sm font-semibold text-violet-700">
                                {formatCurrency(product.salePrice)}
                              </span>
                              <span
                                className={`text-xs ${
                                  stock <= 0 ? 'text-rose-600' : 'text-slate-500'
                                }`}
                              >
                                {stock <= 0
                                  ? 'Sin stock'
                                  : `Stock ${stock}${inCart > 0 ? ` · en carrito ${inCart}` : ''}`}
                              </span>
                            </div>
                          </button>
                        )
                      })}
                    </div>
                  )}
                </section>
              </div>

              <div className="space-y-4">
                <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <h2 className="text-base font-semibold text-slate-900">Carrito</h2>
                      <p className="text-xs text-slate-500">
                        {cart.length === 0
                          ? 'Sin productos cargados'
                          : `${cart.length} ${cart.length === 1 ? 'producto' : 'productos'} · ${cart.reduce((accumulator, item) => accumulator + item.quantity, 0)} unidades`}
                      </p>
                    </div>
                    {cart.length > 0 && (
                      <button
                        type="button"
                        onClick={resetSaleForm}
                        disabled={submittingSale}
                        className="cursor-pointer rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-600 transition enabled:hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-60"
                      >
                        Vaciar
                      </button>
                    )}
                  </div>

                  {calculatedCart.length === 0 ? (
                    <p className="mt-3 rounded-lg border border-dashed border-slate-300 px-3 py-8 text-center text-sm text-slate-500">
                      Buscá o escaneá un producto, o tocá una tarjeta del catálogo para agregarlo
                      al carrito.
                    </p>
                  ) : (
                    <ul className="mt-3 space-y-3">
                      {calculatedCart.map((line) => (
                        <li
                          key={line.productId}
                          className="rounded-lg border border-slate-200 p-3"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <p className="truncate text-sm font-medium text-slate-900">
                                {line.name}
                              </p>
                              <p className="text-xs text-slate-500">
                                {formatCurrency(line.unitPrice)} c/u · EAN{' '}
                                {line.ean13Code || '—'}
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={() => removeCartItem(line.productId)}
                              disabled={submittingSale}
                              className="cursor-pointer rounded-md px-2 py-1 text-xs font-medium text-rose-600 transition enabled:hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-50"
                            >
                              Quitar
                            </button>
                          </div>

                          <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => updateCartQuantity(line.productId, -1)}
                                disabled={submittingSale}
                                aria-label={`Restar ${line.name}`}
                                className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-slate-300 bg-white text-base font-medium text-slate-600 transition enabled:hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-50"
                              >
                                −
                              </button>
                              <span className="w-8 text-center text-sm font-semibold text-slate-900">
                                {line.quantity}
                              </span>
                              <button
                                type="button"
                                onClick={() => updateCartQuantity(line.productId, 1)}
                                disabled={submittingSale || line.quantity >= line.stock}
                                aria-label={`Sumar ${line.name}`}
                                className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-slate-300 bg-white text-base font-medium text-slate-600 transition enabled:hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-50"
                              >
                                +
                              </button>
                            </div>

                            <div className="flex items-center gap-1.5">
                              <label
                                htmlFor={`bonif-type-${line.productId}`}
                                className="sr-only"
                              >
                                Descuento para {line.name}
                              </label>
                              <select
                                id={`bonif-type-${line.productId}`}
                                value={line.bonificationType}
                                onChange={(event) =>
                                  updateCartBonification(
                                    line.productId,
                                    'bonificationType',
                                    event.target.value,
                                  )
                                }
                                disabled={submittingSale}
                                className="rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-700 outline-none transition focus:border-violet-500 focus:ring-2 focus:ring-violet-200 disabled:cursor-not-allowed disabled:bg-slate-50"
                              >
                                <option value="NONE">Sin descuento</option>
                                <option value="MONTO">Monto $</option>
                                <option value="PORCENTAJE">Porcentaje %</option>
                              </select>

                              {line.bonificationType !== 'NONE' && (
                                <>
                                  <label
                                    htmlFor={`bonif-value-${line.productId}`}
                                    className="sr-only"
                                  >
                                    Valor de descuento para {line.name}
                                  </label>
                                  <input
                                    ref={(node) => {
                                      if (node) {
                                        discountInputRefs.current.set(line.productId, node)
                                      } else {
                                        discountInputRefs.current.delete(line.productId)
                                      }
                                    }}
                                    id={`bonif-value-${line.productId}`}
                                    type="number"
                                    min="0"
                                    max={
                                      line.bonificationType === 'PORCENTAJE' ? 100 : undefined
                                    }
                                    step={line.bonificationType === 'PORCENTAJE' ? 1 : '0.01'}
                                    value={line.bonificationValue}
                                    onChange={(event) =>
                                      updateCartBonification(
                                        line.productId,
                                        'bonificationValue',
                                        event.target.value,
                                      )
                                    }
                                    disabled={submittingSale}
                                    placeholder={
                                      line.bonificationType === 'PORCENTAJE' ? '30' : '0.00'
                                    }
                                    className="w-24 rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-700 outline-none transition focus:border-violet-500 focus:ring-2 focus:ring-violet-200 disabled:cursor-not-allowed disabled:bg-slate-50"
                                  />
                                  <span className="text-xs text-slate-500">
                                    {line.bonificationType === 'PORCENTAJE' ? '%' : '$'}
                                  </span>
                                </>
                              )}
                            </div>
                          </div>

                          {line.error && (
                            <p className="mt-2 text-xs text-rose-600">{line.error}</p>
                          )}

                          <div className="mt-2 flex items-center justify-between border-t border-slate-100 pt-2 text-xs">
                            <span className="text-slate-500">
                              Bruto {formatCurrency(line.gross)}
                              {line.discount > 0
                                ? ` · Descuento −${formatCurrency(line.discount)}`
                                : ''}
                            </span>
                            <span className="text-sm font-semibold text-slate-900">
                              {formatCurrency(line.subtotal)}
                            </span>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}

                  <div className="mt-4 space-y-1 border-t border-slate-200 pt-3 text-sm">
                    <div className="flex justify-between text-slate-500">
                      <span>Subtotal bruto</span>
                      <span>{formatCurrency(totals.gross)}</span>
                    </div>
                    <div className="flex justify-between text-slate-500">
                      <span>Descuentos</span>
                      <span>−{formatCurrency(totals.bonification)}</span>
                    </div>
                    <div className="flex justify-between text-base font-semibold text-slate-900">
                      <span>Total</span>
                      <span>{formatCurrency(totals.total)}</span>
                    </div>
                  </div>
                </section>

                <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                  <h2 className="text-base font-semibold text-slate-900">Medio de pago</h2>

                  <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
                    {PAYMENT_METHODS.map((method) => {
                      const active = paymentMethod === method
                      return (
                        <button
                          key={method}
                          type="button"
                          onClick={() => setPaymentMethod(method)}
                          disabled={submittingSale}
                          className={`cursor-pointer rounded-lg border px-3 py-2 text-sm font-medium transition disabled:cursor-not-allowed disabled:opacity-60 ${
                            active
                              ? 'border-violet-500 bg-violet-50 text-violet-700'
                              : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:bg-slate-50'
                          }`}
                        >
                          {PAYMENT_LABELS[method]}
                        </button>
                      )
                    })}
                  </div>

                  {paymentMethod === 'EFECTIVO' && (
                    <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
                      <label
                        htmlFor="cash-received"
                        className="text-xs font-medium text-slate-600"
                      >
                        Monto recibido (vacío = pago exacto)
                      </label>
                      <input
                        id="cash-received"
                        type="number"
                        min="0"
                        step="0.01"
                        value={cashReceived}
                        onChange={(event) => setCashReceived(event.target.value)}
                        disabled={submittingSale}
                        placeholder={String(totals.total)}
                        className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 outline-none transition focus:border-violet-500 focus:ring-2 focus:ring-violet-200 disabled:cursor-not-allowed disabled:bg-slate-50"
                      />
                      <div className="mt-2 flex items-center justify-between gap-2 text-sm">
                        <span className={cashPreview.valid ? 'text-slate-500' : 'text-rose-600'}>
                          {cashPreview.valid ? 'Vuelto' : cashPreview.error}
                        </span>
                        <span
                          className={`font-semibold ${
                            cashPreview.valid ? 'text-emerald-700' : 'text-rose-600'
                          }`}
                        >
                          {cashPreview.valid ? formatCurrency(cashPreview.change) : '—'}
                        </span>
                      </div>
                    </div>
                  )}

                  {paymentMethod === 'COMBINADO' && (
                    <div className="mt-3 space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-3">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-xs font-medium text-slate-600">
                          Partes del pago combinado
                        </p>
                        <button
                          type="button"
                          onClick={addComboPart}
                          disabled={submittingSale}
                          className="cursor-pointer rounded-md border border-slate-300 bg-white px-2 py-1 text-xs font-medium text-slate-600 transition enabled:hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-60"
                        >
                          + Parte
                        </button>
                      </div>

                      {comboParts.map((part) => (
                        <div
                          key={part.key}
                          className="flex flex-wrap items-center gap-2"
                        >
                          <select
                            value={part.method}
                            onChange={(event) =>
                              updateComboPart(part.key, 'method', event.target.value)
                            }
                            disabled={submittingSale}
                            aria-label="Medio de pago de la parte"
                            className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-700 outline-none transition focus:border-violet-500 focus:ring-2 focus:ring-violet-200 disabled:cursor-not-allowed disabled:bg-slate-50"
                          >
                            {NON_COMBO_METHODS.map((method) => (
                              <option
                                key={method}
                                value={method}
                              >
                                {PAYMENT_LABELS[method]}
                              </option>
                            ))}
                          </select>
                          <input
                            type="number"
                            min="0"
                            step="0.01"
                            value={part.amount}
                            onChange={(event) =>
                              updateComboPart(part.key, 'amount', event.target.value)
                            }
                            disabled={submittingSale}
                            placeholder="Monto"
                            aria-label="Monto de la parte"
                            className="w-28 rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-700 outline-none transition focus:border-violet-500 focus:ring-2 focus:ring-violet-200 disabled:cursor-not-allowed disabled:bg-slate-50"
                          />
                          {part.suggestedAmount > 0 &&
                            part.suggestedAmount !== part.amountNumber && (
                            <button
                              type="button"
                              onClick={() => applyComboRemainder(part.key)}
                              disabled={submittingSale}
                              title={`Completar con el resto del total (${formatCurrency(part.suggestedAmount)})`}
                              className="cursor-pointer rounded-md border border-violet-200 bg-violet-50 px-2 py-1 text-xs font-medium text-violet-700 transition enabled:hover:bg-violet-100 disabled:cursor-not-allowed disabled:opacity-60"
                            >
                              Usar resto: {formatCurrency(part.suggestedAmount)}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => removeComboPart(part.key)}
                            disabled={submittingSale || comboParts.length <= 2}
                            className="cursor-pointer rounded-md px-2 py-1 text-xs font-medium text-rose-600 transition enabled:hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-40"
                          >
                            Quitar
                          </button>
                        </div>
                      ))}

                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="text-slate-500">
                          Suma partes: {formatCurrency(comboPreview.sum)}
                        </span>
                        <span
                          className={
                            comboPreview.remaining === 0
                              ? 'font-medium text-emerald-700'
                              : 'font-medium text-amber-700'
                          }
                        >
                          {comboPreview.remaining === 0
                            ? 'Completo'
                            : comboPreview.remaining > 0
                              ? `Faltan ${formatCurrency(comboPreview.remaining)}`
                              : `Excede ${formatCurrency(Math.abs(comboPreview.remaining))}`}
                        </span>
                      </div>
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={handleSubmitSale}
                    disabled={!canSubmitSale}
                    className="mt-4 w-full cursor-pointer rounded-lg bg-violet-600 px-4 py-3 text-sm font-semibold text-white transition enabled:hover:bg-violet-700 disabled:cursor-not-allowed disabled:bg-violet-300"
                  >
                    {submittingSale
                      ? 'Registrando venta…'
                      : `Cobrar ${formatCurrency(totals.total)}`}
                  </button>
                  <p className="mt-2 text-center text-xs text-slate-500">
                    El stock se descuenta en EspoCRM al confirmar la venta.
                  </p>
                </section>
              </div>
            </div>

            <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h2 className="text-base font-semibold text-slate-900">Ventas del turno</h2>
                  <p className="text-sm text-slate-500">
                    Las ventas anuladas se conservan para auditoría y no suman al arqueo.
                  </p>
                </div>
                <span className="text-xs text-slate-500">
                  {shiftSales.length} {shiftSales.length === 1 ? 'venta' : 'ventas'}
                </span>
              </div>

              {shiftSales.length === 0 ? (
                <p className="mt-3 rounded-lg border border-dashed border-slate-300 px-3 py-6 text-center text-sm text-slate-500">
                  Todavía no hay ventas en este turno.
                </p>
              ) : (
                <div className="mt-3 overflow-x-auto">
                  <table className="min-w-full text-left text-sm">
                    <thead>
                      <tr className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
                        <th className="py-2 pr-3 font-medium">Venta</th>
                        <th className="py-2 pr-3 font-medium">Hora</th>
                        <th className="py-2 pr-3 font-medium">Ítems</th>
                        <th className="py-2 pr-3 font-medium">Pago</th>
                        <th className="py-2 pr-3 text-right font-medium">Total</th>
                        <th className="py-2 pr-3 font-medium">Estado</th>
                        <th className="py-2 text-right font-medium">Acciones</th>
                      </tr>
                    </thead>
                    <tbody>
                      {shiftSales.map((sale) => (
                        <tr
                          key={sale.id}
                          className={`border-b border-slate-100 last:border-0 ${
                            sale.status === 'ANULADA' ? 'text-slate-400' : 'text-slate-700'
                          }`}
                        >
                          <td className="py-2 pr-3 font-medium">#{sale.id}</td>
                          <td className="whitespace-nowrap py-2 pr-3">
                            {formatDateTime(sale.createdAt)}
                          </td>
                          <td className="py-2 pr-3">{sale.itemsCount}</td>
                          <td className="py-2 pr-3">
                            {PAYMENT_LABELS[sale.paymentMethod] ?? sale.paymentMethod}
                          </td>
                          <td
                            className={`py-2 pr-3 text-right font-semibold ${
                              sale.status === 'ANULADA' ? 'line-through' : ''
                            }`}
                          >
                            {formatCurrency(sale.total)}
                          </td>
                          <td className="py-2 pr-3">
                            <span
                              className={`inline-flex rounded-full border px-2 py-0.5 text-xs font-medium ${
                                sale.status === 'COMPLETADA'
                                  ? 'border-emerald-200 bg-emerald-100 text-emerald-700'
                                  : 'border-rose-200 bg-rose-100 text-rose-700'
                              }`}
                            >
                              {sale.status}
                            </span>
                          </td>
                          <td className="whitespace-nowrap py-2 text-right">
                            <button
                              type="button"
                              onClick={() => handleViewSale(sale.id)}
                              disabled={receiptLoadingId !== null}
                              className="cursor-pointer rounded-md px-2 py-1 text-xs font-medium text-violet-700 transition enabled:hover:bg-violet-50 disabled:cursor-not-allowed disabled:opacity-50"
                            >
                              {receiptLoadingId === sale.id ? 'Cargando…' : 'Reimprimir'}
                            </button>
                            {sale.status === 'COMPLETADA' && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => handleEditSale(sale.id)}
                                  disabled={
                                    editLoadingId !== null ||
                                    receiptLoadingId !== null ||
                                    voidingSale ||
                                    submittingSale
                                  }
                                  className="ml-1 cursor-pointer rounded-md px-2 py-1 text-xs font-medium text-violet-700 transition enabled:hover:bg-violet-50 disabled:cursor-not-allowed disabled:opacity-50"
                                >
                                  {editLoadingId === sale.id ? 'Cargando…' : 'Modificar'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => requestVoid(sale)}
                                  disabled={
                                    editLoadingId !== null ||
                                    voidingSale ||
                                    submittingSale
                                  }
                                  className="ml-1 cursor-pointer rounded-md px-2 py-1 text-xs font-medium text-rose-600 transition enabled:hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-50"
                                >
                                  Anular
                                </button>
                              </>
                            )}
                            {sale.status === 'ANULADA' && (
                              <button
                                type="button"
                                onClick={() => requestReactivate(sale)}
                                disabled={
                                  editLoadingId !== null ||
                                  reactivatingSale ||
                                  voidingSale ||
                                  submittingSale
                                }
                                className="ml-1 cursor-pointer rounded-md px-2 py-1 text-xs font-medium text-emerald-700 transition enabled:hover:bg-emerald-50 disabled:cursor-not-allowed disabled:opacity-50"
                              >
                                Reactivar
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </>
        )}

        {closeOpen && shift && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 print:hidden"
            role="dialog"
            aria-modal="true"
          >
            <form
              onSubmit={handleCloseShift}
              className="w-full max-w-md rounded-xl bg-white p-5 shadow-xl"
            >
              <h2 className="text-base font-semibold text-slate-900">
                Cerrar caja · Turno #{shift.id}
              </h2>
              <p className="mt-1 text-sm text-slate-500">
                Ingresá el efectivo real contado en caja. El sistema lo compara con el teórico
                (monto inicial + efectivo de ventas completadas).
              </p>

              <dl className="mt-4 space-y-1 rounded-lg bg-slate-50 p-3 text-sm">
                <div className="flex justify-between">
                  <dt className="text-slate-500">Monto inicial</dt>
                  <dd className="text-slate-800">{formatCurrency(shift.initialAmount)}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-slate-500">Efectivo de ventas</dt>
                  <dd className="text-slate-800">
                    {formatCurrency(shift.summary?.cashTotal ?? 0)}
                  </dd>
                </div>
                <div className="flex justify-between border-t border-slate-200 pt-1 font-semibold text-slate-900">
                  <dt>Teórico</dt>
                  <dd>{formatCurrency(theoreticalClose)}</dd>
                </div>
              </dl>

              <div className="mt-3">
                <label
                  htmlFor="final-real"
                  className="text-sm font-medium text-slate-700"
                >
                  Efectivo real contado
                </label>
                <input
                  id="final-real"
                  type="number"
                  min="0"
                  step="0.01"
                  value={finalRealAmount}
                  onChange={(event) => setFinalRealAmount(event.target.value)}
                  disabled={closingShift}
                  placeholder="0.00"
                  autoFocus
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 outline-none transition focus:border-violet-500 focus:ring-2 focus:ring-violet-200 disabled:cursor-not-allowed disabled:bg-slate-50"
                />
              </div>

              {closePreview.valid && (
                <p
                  className={`mt-2 text-sm font-medium ${
                    closePreview.difference === 0
                      ? 'text-emerald-700'
                      : closePreview.difference > 0
                        ? 'text-amber-700'
                        : 'text-rose-700'
                  }`}
                >
                  Diferencia: {formatCurrency(closePreview.difference)}
                </p>
              )}

              {error && (
                <p className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">
                  {error}
                </p>
              )}

              <div className="mt-5 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={closeCloseModal}
                  disabled={closingShift}
                  className="cursor-pointer rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-600 transition enabled:hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={closingShift || !closePreview.valid}
                  className="cursor-pointer rounded-lg bg-rose-600 px-4 py-2 text-sm font-medium text-white transition enabled:hover:bg-rose-700 disabled:cursor-not-allowed disabled:bg-rose-300"
                >
                  {closingShift ? 'Cerrando…' : 'Confirmar cierre'}
                </button>
              </div>
            </form>
          </div>
        )}

        {receipt && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 print:hidden"
            role="dialog"
            aria-modal="true"
          >
            <div className="flex max-h-[90vh] w-full max-w-md flex-col overflow-hidden rounded-xl bg-white shadow-xl">
              <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4">
                <div>
                  <h2 className="text-base font-semibold text-slate-900">
                    Comprobante de venta #{receipt.id}
                  </h2>
                  <p className="text-xs text-slate-500">
                    {receipt.status === 'ANULADA'
                      ? 'Venta anulada'
                      : 'Comprobante no fiscal · listo para imprimir'}
                  </p>
                </div>
              </div>

              <div className="overflow-y-auto bg-slate-50 px-5 py-4">
                <div className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm">
                  <ReceiptTicket sale={receipt} />
                </div>
              </div>

              <div className="flex flex-wrap justify-end gap-2 border-t border-slate-200 px-5 py-3">
                <button
                  type="button"
                  onClick={closeReceipt}
                  className="cursor-pointer rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-600 transition hover:bg-slate-100"
                >
                  Cerrar
                </button>
                <button
                  type="button"
                  onClick={handlePrintReceipt}
                  className="cursor-pointer rounded-lg bg-violet-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-violet-700"
                >
                  Imprimir comprobante
                </button>
              </div>
            </div>
          </div>
        )}

        {editingSale && (
          <EditSaleModal
            sale={editingSale}
            products={products}
            onClose={() => setEditingSale(null)}
            onSaved={handleSaleUpdated}
          />
        )}

        {saleToVoid && (
          <ConfirmDialog
            title={`Anular venta #${saleToVoid.id}`}
            message={`¿Anular la venta #${saleToVoid.id} por ${formatCurrency(saleToVoid.total)}? Se restituirá el stock en EspoCRM y la venta quedará ANULADA en el turno.`}
            confirmLabel={voidingSale ? 'Anulando…' : 'Anular venta'}
            cancelLabel="Volver"
            danger
            disabled={voidingSale}
            onConfirm={handleConfirmVoid}
            onCancel={() => {
              if (!voidingSale) {
                setSaleToVoid(null)
                setError('')
              }
            }}
          />
        )}

        {saleToReactivate && (
          <ConfirmDialog
            title={`Reactivar venta #${saleToReactivate.id}`}
            message={`¿Reactivar la venta #${saleToReactivate.id} por ${formatCurrency(saleToReactivate.total)}? Volverá a COMPLETADA y se descontará nuevamente el stock en EspoCRM.`}
            confirmLabel={reactivatingSale ? 'Reactivando…' : 'Reactivar venta'}
            cancelLabel="Volver"
            disabled={reactivatingSale}
            onConfirm={handleConfirmReactivate}
            onCancel={() => {
              if (!reactivatingSale) {
                setSaleToReactivate(null)
                setError('')
              }
            }}
          />
        )}
      </div>

      {receipt && (
        <div className="hidden bg-white p-6 print:block">
          <ReceiptTicket sale={receipt} />
        </div>
      )}
    </>
  )
}

export default CashRegisterView
