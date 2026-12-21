/**
 * Parser de pedidos en lenguaje informal para WhatsApp.
 *
 * Es un módulo puro (no toca la base) para poder testearlo fácilmente:
 * recibe el texto del mensaje, el tipo de contacto (`PROVEEDOR` / `CLIENTE`) y
 * el catálogo local (`ProductoCache` + `AliasProducto`), y devuelve los ítems
 * detectados junto con el estado propuesto (`PROCESADO`, `REVISION_MANUAL` o
 * `IGNORADO`).
 *
 * Reglas principales:
 * - Normaliza sin mayúsculas, acentos ni signos (`Doña Paula` -> `dona paula`).
 * - Busca productos por alias (`AliasProducto`), nombre del producto y EAN-13.
 * - La confianza de cada coincidencia se compara con `umbral_certeza`.
 * - Si un alias/nombre coincide con más de un producto, es ambiguo.
 * - Extrae cantidades numéricas, en palabras y `docena` / `media docena`.
 * - `caja` / `cajón` / `pack` no tienen equivalencia en botellas: no se adivina,
 *   se deriva a revisión manual.
 * - Cualquier mensaje con productos o cantidades pero con algún dato dudoso va a
 *   `REVISION_MANUAL`. Si no hay ni producto ni cantidad, es `IGNORADO`.
 * - Los pedidos de contactos `CLIENTE` (`VENTA_MAYORISTA`) siempre quedan en
 *   `REVISION_MANUAL` en esta etapa (aprobación manual posterior).
 */

export const DEFAULT_UMBRAL_CERTEZA = 0.8;

const SCORE_EXACT_PHRASE = 1;
const SCORE_ALL_TOKENS = 0.95;
const SCORE_FUZZY_TOKENS = 0.85;

const WORD_NUMBERS = Object.freeze({
  uno: 1,
  dos: 2,
  tres: 3,
  cuatro: 4,
  cinco: 5,
  seis: 6,
  siete: 7,
  ocho: 8,
  nueve: 9,
  diez: 10,
  once: 11,
  doce: 12,
  trece: 13,
  catorce: 14,
  quince: 15,
  dieciseis: 16,
  diecisiete: 17,
  dieciocho: 18,
  diecinueve: 19,
  veinte: 20,
  veintiuno: 21,
  veintiun: 21,
  veintiuna: 21,
  veintidos: 22,
  veintitres: 23,
  veinticuatro: 24,
  veinticinco: 25,
  veintiseis: 26,
  veintisiete: 27,
  veintiocho: 28,
  veintinueve: 29,
  treinta: 30,
  cuarenta: 40,
  cincuenta: 50,
  sesenta: 60,
  setenta: 70,
  ochenta: 80,
  noventa: 90,
  cien: 100,
});

const WORD_NUMBER_KEYS = Object.keys(WORD_NUMBERS).sort(
  (a, b) => b.length - a.length
);

const UNIT_ALIASES = Object.freeze({
  botella: "botella",
  botellas: "botella",
  botellita: "botella",
  botellitas: "botella",
  unidad: "unidad",
  unidades: "unidad",
  unid: "unidad",
  u: "unidad",
  docena: "docena",
  docenas: "docena",
  caja: "caja",
  cajas: "caja",
  cajon: "cajon",
  cajones: "cajon",
  pack: "pack",
  packs: "pack",
});

const AMBIGUOUS_UNITS = new Set(["caja", "cajon", "pack"]);

const UNIT_PATTERN =
  "botellas?|botellitas?|unidades?|unid|u|docenas?|cajas?|cajones?|packs?";

function normalizeUnit(rawUnit) {
  if (!rawUnit) return null;
  const normalized = normalizeText(rawUnit);
  return UNIT_ALIASES[normalized] ?? null;
}

/**
 * Pasa un texto a minúsculas, sin acentos ni signos, con espacios simples.
 * Es la forma canónica para comparar alias, nombres y unidades.
 */
export function normalizeText(value) {
  if (typeof value !== "string") return "";

  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function levenshtein(a, b) {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;

  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);

  for (let i = 1; i <= a.length; i += 1) {
    const current = [i];
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      current[j] = Math.min(
        current[j - 1] + 1,
        previous[j] + 1,
        previous[j - 1] + cost
      );
    }
    previous = current;
  }

  return previous[b.length];
}

function containsPhrase(haystackTokens, needleTokens) {
  if (needleTokens.length === 0 || needleTokens.length > haystackTokens.length) {
    return false;
  }

  for (let i = 0; i <= haystackTokens.length - needleTokens.length; i += 1) {
    let matches = true;
    for (let j = 0; j < needleTokens.length; j += 1) {
      if (haystackTokens[i + j] !== needleTokens[j]) {
        matches = false;
        break;
      }
    }
    if (matches) return true;
  }

  return false;
}

function containsAllTokens(haystackTokens, needleTokens) {
  const remaining = [...haystackTokens];

  for (const token of needleTokens) {
    const index = remaining.indexOf(token);
    if (index === -1) return false;
    remaining.splice(index, 1);
  }

  return true;
}

function fuzzyTokenMatches(needleToken, haystackToken) {
  if (needleToken === haystackToken) return true;
  if (needleToken.length < 5) return false;
  if (Math.abs(needleToken.length - haystackToken.length) > 1) return false;
  return levenshtein(needleToken, haystackToken) <= 1;
}

function containsAllTokensFuzzy(haystackTokens, needleTokens) {
  const remaining = [...haystackTokens];

  for (const needleToken of needleTokens) {
    const index = remaining.findIndex((candidate) =>
      fuzzyTokenMatches(needleToken, candidate)
    );
    if (index === -1) return false;
    remaining.splice(index, 1);
  }

  return true;
}

function scoreCandidate(candidateTokens, lineTokens) {
  if (candidateTokens.length === 0) return null;
  if (containsPhrase(lineTokens, candidateTokens)) return SCORE_EXACT_PHRASE;
  if (containsAllTokens(lineTokens, candidateTokens)) return SCORE_ALL_TOKENS;
  if (containsAllTokensFuzzy(lineTokens, candidateTokens)) {
    return SCORE_FUZZY_TOKENS;
  }
  return null;
}

function addCandidate(map, productId, rawText, threshold, source) {
  const text = normalizeText(rawText);
  if (!text) return;

  const key = `${productId}|${text}`;
  const existing = map.get(key);

  if (existing) {
    // Una alias explícita manda sobre el nombre derivado del producto.
    if (source === "alias") {
      existing.threshold = threshold;
      existing.source = source;
    }
    return;
  }

  map.set(key, {
    productId,
    text,
    tokens: text.split(" ").filter(Boolean),
    threshold,
    source,
  });
}

/**
 * Arma la lista de candidatos de búsqueda a partir de productos y alias.
 * Incluye el nombre completo, el nombre sin volumen (ej. sin `750 ml`) y el EAN-13.
 * `productos` y `aliases` usan los nombres de columnas de la BD local.
 */
export function buildAliasCandidates(products = [], aliases = []) {
  const productById = new Map();
  const candidatesByKey = new Map();

  for (const product of products) {
    const productId = product?.id_producto;
    if (!productId) continue;

    productById.set(productId, product);
    addCandidate(
      candidatesByKey,
      productId,
      product.nombre,
      DEFAULT_UMBRAL_CERTEZA,
      "name"
    );

    const coreName = normalizeText(product.nombre)
      .replace(/\b\d+\s*(?:ml|cc|litros?|l)\b/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (coreName) {
      addCandidate(
        candidatesByKey,
        productId,
        coreName,
        DEFAULT_UMBRAL_CERTEZA,
        "name"
      );
    }

    if (product.codigo_ean13) {
      addCandidate(
        candidatesByKey,
        productId,
        product.codigo_ean13,
        DEFAULT_UMBRAL_CERTEZA,
        "ean"
      );
    }
  }

  for (const alias of aliases) {
    const productId = alias?.id_producto;
    if (!productId || !productById.has(productId)) continue;

    const parsedThreshold = Number(alias?.umbral_certeza);
    const threshold = Number.isFinite(parsedThreshold)
      ? parsedThreshold
      : DEFAULT_UMBRAL_CERTEZA;

    addCandidate(
      candidatesByKey,
      productId,
      alias?.texto_alias,
      threshold,
      "alias"
    );
  }

  return {
    candidates: [...candidatesByKey.values()],
    productById,
  };
}

/**
 * Separa un mensaje en renglones/ítems. Además de saltos de línea y signos,
 * corta en ` y ` / ` e ` para frases del tipo "2 Trapiche y 3 Norton".
 */
export function splitMessageSegments(text) {
  if (typeof text !== "string") return [];

  return text
    .split(/\r?\n|[;,+•·]|\s+(?:y|e)\s+/i)
    .map((segment) => segment.trim())
    .filter(Boolean);
}

function matchProduct(normalizedLine, candidates, productById) {
  const lineTokens = normalizedLine.split(" ").filter(Boolean);
  const scored = [];

  for (const candidate of candidates) {
    const confidence = scoreCandidate(candidate.tokens, lineTokens);
    if (confidence === null) continue;
    scored.push({ ...candidate, confidence });
  }

  if (scored.length === 0) return { status: "none" };

  const eligible = scored.filter(
    (match) => match.confidence >= match.threshold
  );

  const compare = (a, b) =>
    b.confidence - a.confidence ||
    b.tokens.length - a.tokens.length ||
    b.text.length - a.text.length;

  if (eligible.length === 0) {
    const best = [...scored].sort(compare)[0];
    return {
      status: "below_threshold",
      confidence: best.confidence,
      threshold: best.threshold,
      matchedText: best.text,
    };
  }

  const sorted = [...eligible].sort(compare);
  const top = sorted[0];

  const hasRival = sorted.some(
    (match) =>
      match.productId !== top.productId &&
      match.confidence === top.confidence &&
      match.tokens.length === top.tokens.length
  );

  if (hasRival) {
    return { status: "ambiguous", confidence: top.confidence };
  }

  const product = productById.get(top.productId);
  return {
    status: "matched",
    productId: top.productId,
    productName: product?.nombre ?? null,
    unitPrice: Number(product?.precio_venta) || 0,
    confidence: top.confidence,
    threshold: top.threshold,
    matchedText: top.text,
  };
}

/**
 * Extrae la cantidad de una línea ya normalizada.
 * Devuelve `{ status, quantity, unit }` con status:
 * - `ok`: cantidad utilizable.
 * - `missing`: no se encontró cantidad.
 * - `ambiguous`: hay más de una cantidad o un valor inválido.
 * - `ambiguous_unit`: la unidad (`caja`, `cajón`, `pack`) no tiene equivalencia.
 */
export function extractQuantity(normalizedLine) {
  let work = normalizeText(normalizedLine);

  // Ignorar volúmenes (750 ml, 1,5 l) y años para que no se confundan con cantidad.
  work = work
    .replace(/\b\d{1,4}\s*(?:ml|cc|litros?|l)\b/g, " ")
    .replace(/\b(?:19|20)\d{2}\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  const candidates = [];

  if (/\bmedia\s+docena\b/.test(work)) {
    candidates.push({ value: 6, unit: "unidad" });
    work = work
      .replace(/\bmedia\s+docena\b/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  const numberRegex = new RegExp(
    `\\b(\\d{1,4})(?:\\s*x)?(?:\\s+(${UNIT_PATTERN}))?\\b`,
    "g"
  );
  let match;
  while ((match = numberRegex.exec(work)) !== null) {
    candidates.push({
      value: Number(match[1]),
      unit: normalizeUnit(match[2]),
    });
  }

  const wordRegex = new RegExp(
    `\\b(${WORD_NUMBER_KEYS.join("|")})(?:\\s+(${UNIT_PATTERN}))?\\b`,
    "g"
  );
  while ((match = wordRegex.exec(work)) !== null) {
    candidates.push({
      value: WORD_NUMBERS[match[1]],
      unit: normalizeUnit(match[2]),
    });
  }

  const oneRegex = new RegExp(`\\b(?:un|una)\\s+(${UNIT_PATTERN})\\b`, "g");
  while ((match = oneRegex.exec(work)) !== null) {
    candidates.push({ value: 1, unit: normalizeUnit(match[1]) });
  }

  if (
    /\bdocenas?\b/.test(work) &&
    !candidates.some((candidate) => candidate.unit === "docena")
  ) {
    candidates.push({ value: 1, unit: "docena" });
  }

  if (candidates.length === 0) {
    return { status: "missing", quantity: null, unit: null };
  }
  if (candidates.length > 1) {
    return { status: "ambiguous", quantity: null, unit: null };
  }

  const picked = candidates[0];
  const detectedUnit = work.match(new RegExp(`\\b(${UNIT_PATTERN})\\b`));
  const unit =
    normalizeUnit(picked.unit) ?? normalizeUnit(detectedUnit?.[1]) ?? null;

  if (!Number.isInteger(picked.value) || picked.value <= 0) {
    return { status: "ambiguous", quantity: null, unit };
  }

  if (unit && AMBIGUOUS_UNITS.has(unit)) {
    return { status: "ambiguous_unit", quantity: picked.value, unit };
  }

  if (unit === "docena") {
    return { status: "ok", quantity: picked.value * 12, unit: "unidad" };
  }

  return {
    status: "ok",
    quantity: picked.value,
    unit: unit ?? "unidad",
  };
}

function analyzeSegment(rawText, candidates, productById) {
  const normalized = normalizeText(rawText);
  if (!normalized) return null;

  const quantityInfo = extractQuantity(normalized);
  const productMatch = matchProduct(normalized, candidates, productById);

  const hasProductSignal = productMatch.status !== "none";
  const hasQuantitySignal = quantityInfo.status !== "missing";
  if (!hasProductSignal && !hasQuantitySignal) return null;

  const issues = [];
  if (productMatch.status === "ambiguous") {
    issues.push("producto ambiguo");
  } else if (productMatch.status === "below_threshold") {
    issues.push("coincidencia de producto por debajo del umbral");
  } else if (productMatch.status === "none") {
    issues.push("producto no identificado");
  }

  if (quantityInfo.status === "missing") {
    issues.push("cantidad faltante");
  } else if (quantityInfo.status === "ambiguous") {
    issues.push("cantidad ambigua");
  } else if (quantityInfo.status === "ambiguous_unit") {
    issues.push("unidad de cantidad ambigua (caja/cajon/pack)");
  }

  const matched = productMatch.status === "matched";

  return {
    rawText,
    productId: matched ? productMatch.productId : null,
    productName: matched ? productMatch.productName : null,
    quantity: quantityInfo.quantity,
    unit: quantityInfo.unit,
    unitPrice: matched ? productMatch.unitPrice : 0,
    confidence: productMatch.confidence ?? null,
    matchedText: productMatch.matchedText ?? null,
    issues,
    status: issues.length === 0 ? "ok" : "review",
  };
}

/**
 * Interpreta el texto de un mensaje aceptado por la whitelist.
 *
 * @param {string} text Texto crudo del mensaje.
 * @param {object} options
 * @param {"PROVEEDOR"|"CLIENTE"} options.contactType Tipo de contacto en `ContactoCache`.
 * @param {Array<object>} [options.products] Filas activas de `ProductoCache`.
 * @param {Array<object>} [options.aliases] Filas de `AliasProducto`.
 * @returns {{
 *   status: "PROCESADO"|"REVISION_MANUAL"|"IGNORADO",
 *   orderType: "COMPRA_PROVEEDOR"|"VENTA_MAYORISTA",
 *   contactType: string,
 *   items: Array<object>,
 *   total: number,
 *   reviewReasons: string[],
 *   detail: string|null
 * }}
 */
export function parseOrderMessage(
  text,
  { contactType, products = [], aliases = [] } = {}
) {
  const isProvider = contactType === "PROVEEDOR";
  const orderType = isProvider ? "COMPRA_PROVEEDOR" : "VENTA_MAYORISTA";

  const { candidates, productById } = buildAliasCandidates(products, aliases);
  const segments = splitMessageSegments(text);
  const items = [];

  for (const segment of segments) {
    const item = analyzeSegment(segment, candidates, productById);
    if (item) items.push(item);
  }

  if (items.length === 0) {
    return {
      status: "IGNORADO",
      orderType,
      contactType,
      items: [],
      total: 0,
      reviewReasons: [],
      detail: "Sin productos ni cantidades detectadas.",
    };
  }

  const reviewReasons = [
    ...new Set(items.flatMap((item) => item.issues)),
  ];
  const isClient = contactType === "CLIENTE";

  if (isClient) {
    reviewReasons.push("venta mayorista pendiente de aprobación manual");
  }

  const hasIssues = items.some((item) => item.issues.length > 0);
  const status = !isClient && !hasIssues ? "PROCESADO" : "REVISION_MANUAL";

  const total = Number(
    items
      .reduce(
        (accumulator, item) =>
          accumulator + item.unitPrice * (item.quantity ?? 1),
        0
      )
      .toFixed(2)
  );

  return {
    status,
    orderType,
    contactType,
    items,
    total,
    reviewReasons,
    detail:
      status === "REVISION_MANUAL"
        ? `Revisión manual: ${reviewReasons.join("; ")}`
        : null,
  };
}
