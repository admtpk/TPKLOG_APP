const STORAGE_KEY = "tpklog.v1";
const AUTH_KEY = "tpklog.auth.v1";
const INACTIVITY_LIMIT_MS = 15 * 60 * 1000;
const SUPABASE_URL = "https://celvhcfnhyjgosqburno.supabase.co";
const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_9olcLIBimojQI9sMWLesOA_OowTupUu";
const SUPABASE_STATE_TABLE = "tpklog_app_state";
const SUPABASE_STATE_ID = "principal";
const SUPABASE_FILE_BUCKET = "tpklog-arquivos";
const SUPABASE_NFSE_FUNCTION = `${SUPABASE_URL}/functions/v1/emitir-nfse`;
const TPKLOG_ORIGIN_ADDRESS = "Av Antônio Miranda, 333, Vila Ideal, Juiz de Fora, MG";
const MAX_TABLE_RENDER_ROWS = 500;
const MAX_IMPORT_DETAIL_ROWS = 120;
const MAX_LOCAL_CACHE_INVOICES = 20000;

let cloudSaveTimer = null;
let cloudSavePromise = null;
let cloudSaveAgain = false;
let applyingRemoteState = false;
let lastRemoteUpdatedAt = "";
let lastForcedRemoteLoadAt = 0;
let importInvoiceLookup = null;

const statuses = [
  "Recebida",
  "Em separação",
  "Aguardando rota",
  "Em rota",
  "Entregue",
  "Entrega parcial",
  "Devolução parcial",
  "Devolução total",
  "NF refaturada",
  "Refaturamento",
  "Local fechado",
  "Não deu tempo",
  "Cliente recusou",
  "Endereço errado"
];

const issueStatuses = new Set([
  "Entrega parcial",
  "Devolução parcial",
  "Devolução total",
  "NF refaturada",
  "Refaturamento",
  "Local fechado",
  "Não deu tempo",
  "Cliente recusou",
  "Endereço errado"
]);

const returnStatuses = new Set([
  "Entrega parcial",
  "Devolução parcial",
  "Devolução total",
  "NF refaturada",
  "Refaturamento",
  "Cliente recusou"
]);

const transitStatuses = new Set(["Em rota"]);
const depositStatuses = new Set(["Recebida", "Em separação", "Aguardando rota"]);
const finalRouteStatuses = new Set(["Entregue", "Entrega parcial", "Devolução parcial", "Devolução total", "Cliente recusou"]);
const rerouteAfterStatus = new Set(["Local fechado", "Não deu tempo", "Endereço errado", "NF refaturada", "Refaturamento"]);

const defaultFreightRules = [
  { id: "rule-dec-jf", supplier: "DEC", region: "JF", basis: "percentGoods", value: 4, active: true, note: "DEC - Juiz de Fora" },
  { id: "rule-dec-int", supplier: "DEC", region: "INT", basis: "percentGoods", value: 5.5, active: true, note: "DEC - demais cidades" },
  { id: "rule-dvl-jf", supplier: "DVL", region: "JF", basis: "percentGoods", value: 4, active: true, note: "DVL - Juiz de Fora" },
  { id: "rule-dvl-int", supplier: "DVL", region: "INT", basis: "percentGoods", value: 6.5, active: true, note: "DVL - demais cidades" },
  { id: "rule-danone", supplier: "DANONE", region: "TODOS", basis: "perKg", value: 0.9, active: true, note: "Danone por kg" },
  { id: "rule-natural", supplier: "NATURAL ONE", region: "TODOS", basis: "perKg", value: 0.9, active: true, note: "Natural One por kg" },
  { id: "rule-nutricia", supplier: "NUTRICIA", region: "TODOS", basis: "perKg", value: 0.9, active: true, note: "Nutricia por kg" },
  { id: "rule-medical", supplier: "MEDICAL", region: "TODOS", basis: "perKg", value: 0.9, active: true, note: "Medical por kg" },
  { id: "rule-canto-int", supplier: "CANTO DE MINAS", region: "INT", basis: "perKg", value: 1.5, active: true, note: "Canto de Minas interior" },
  { id: "rule-padrao-jf", supplier: "PADRÃO", region: "JF", basis: "perKg", value: 1.3, active: true, note: "Regra geral Juiz de Fora" },
  { id: "rule-padrao-int", supplier: "PADRÃO", region: "INT", basis: "perKg", value: 1.7, active: true, note: "Regra geral demais cidades" }
];

let activeFreightRules = structuredClone(defaultFreightRules);

const defaultRouteCostSettings = {
  helperCost: 100,
  overnightCost: 220
};

const defaultRouteCostRules = [
  { id: "cost-util-refrigerado", vehicleType: "utilitario", loadType: "refrigerado", daily: 350, kmRate: 0.90, jfDaily: 350, active: true },
  { id: "cost-util-seco", vehicleType: "utilitario", loadType: "seco", daily: 300, kmRate: 0.70, jfDaily: 300, active: true },
  { id: "cost-van-refrigerado", vehicleType: "van", loadType: "refrigerado", daily: 450, kmRate: 1.20, jfDaily: 450, active: true },
  { id: "cost-van-seco", vehicleType: "van", loadType: "seco", daily: 350, kmRate: 1.00, jfDaily: 350, active: true },
  { id: "cost-34-refrigerado", vehicleType: "caminhao34", loadType: "refrigerado", daily: 750, kmRate: 1.70, jfDaily: 700, active: true },
  { id: "cost-34-seco", vehicleType: "caminhao34", loadType: "seco", daily: 500, kmRate: 1.50, jfDaily: 450, active: true }
];

const defaultXmlRules = [
  { id: "xml-ita-cargo", field: "cargoOrder", supplier: "ITA", mode: "afterMarker", marker: "CG.:", missingAction: "manual", active: true },
  { id: "xml-dec-cargo", field: "cargoOrder", supplier: "DEC", mode: "afterMarker", marker: "NroCarga:", missingAction: "manual", active: true },
  { id: "xml-dvl-cargo", field: "cargoOrder", supplier: "DVL", mode: "manual", marker: "", missingAction: "unknown", active: true },
  { id: "xml-todos-pedido", field: "orderNumber", supplier: "TODOS", mode: "afterMarker", marker: "PEDIDO:", missingAction: "ignore", active: true },
  { id: "xml-todos-vendedor", field: "seller", supplier: "TODOS", mode: "afterMarker", marker: "VEND.:", missingAction: "ignore", active: true },
  { id: "xml-todos-cliente", field: "clientCode", supplier: "TODOS", mode: "afterMarker", marker: "PEDIDO:", missingAction: "ignore", active: true }
];

let activeXmlRules = structuredClone(defaultXmlRules);

const defaultHolidays = [
  { id: "hol-2026-01-01", date: "2026-01-01", city: "NACIONAL", name: "Confraternização Universal", type: "NACIONAL" },
  { id: "hol-2026-02-16", date: "2026-02-16", city: "NACIONAL", name: "Carnaval", type: "PONTO FACULTATIVO" },
  { id: "hol-2026-02-17", date: "2026-02-17", city: "NACIONAL", name: "Carnaval", type: "PONTO FACULTATIVO" },
  { id: "hol-2026-02-18", date: "2026-02-18", city: "NACIONAL", name: "Quarta-feira de Cinzas", type: "PONTO FACULTATIVO" },
  { id: "hol-2026-04-03", date: "2026-04-03", city: "NACIONAL", name: "Paixão de Cristo", type: "NACIONAL" },
  { id: "hol-2026-04-21", date: "2026-04-21", city: "NACIONAL", name: "Tiradentes", type: "NACIONAL" },
  { id: "hol-2026-05-01", date: "2026-05-01", city: "NACIONAL", name: "Dia Mundial do Trabalho", type: "NACIONAL" },
  { id: "hol-2026-06-04", date: "2026-06-04", city: "NACIONAL", name: "Corpus Christi", type: "PONTO FACULTATIVO" },
  { id: "hol-2026-09-07", date: "2026-09-07", city: "NACIONAL", name: "Independência do Brasil", type: "NACIONAL" },
  { id: "hol-2026-10-12", date: "2026-10-12", city: "NACIONAL", name: "Nossa Senhora Aparecida", type: "NACIONAL" },
  { id: "hol-2026-11-02", date: "2026-11-02", city: "NACIONAL", name: "Finados", type: "NACIONAL" },
  { id: "hol-2026-11-15", date: "2026-11-15", city: "NACIONAL", name: "Proclamação da República", type: "NACIONAL" },
  { id: "hol-2026-11-20", date: "2026-11-20", city: "NACIONAL", name: "Dia Nacional de Zumbi e da Consciência Negra", type: "NACIONAL" },
  { id: "hol-2026-12-25", date: "2026-12-25", city: "NACIONAL", name: "Natal", type: "NACIONAL" },
  { id: "hol-jf-2026-06-13", date: "2026-06-13", city: "JUIZ DE FORA", name: "Santo Antônio", type: "MUNICIPAL" }
];

const demoData = {
  drivers: [
    { id: "m1", name: "Carlos Silva", phone: "(32) 99901-1001" },
    { id: "m2", name: "João Pereira", phone: "(32) 99902-1002" },
    { id: "m3", name: "Marcos Lima", phone: "(32) 99903-1003" }
  ],
  vehicles: [
    { id: "v1", plate: "TPK-1A23", model: "HR Baú", type: "utilitario", capacity: "650 kg", dry: true, refrigerated: true, frozen: false, driverId: "m1", monthlyCost: 8200 },
    { id: "v2", plate: "TPK-4B56", model: "VUC", type: "vuc", capacity: "1500 kg", dry: true, refrigerated: false, frozen: false, driverId: "m2", monthlyCost: 9800 },
    { id: "v3", plate: "TPK-7C89", model: "3/4", type: "caminhao34", capacity: "3500 kg", dry: true, refrigerated: true, frozen: true, driverId: "m3", monthlyCost: 11200 }
  ],
  helpers: [
    { id: "h1", name: "Ajudante TPK", cpf: "00000000000", phone: "(32) 99900-0000" }
  ],
  routes: [
    { id: "r1", date: "2026-05-20", name: "JF Centro", driverId: "m1", vehicleId: "v1", cost: 430 },
    { id: "r2", date: "2026-05-20", name: "Interior Zona da Mata", driverId: "m2", vehicleId: "v2", cost: 780 },
    { id: "r3", date: "2026-05-19", name: "Barbacena e região", driverId: "m3", vehicleId: "v3", cost: 910 }
  ],
  invoices: [
    { id: "n1", number: "45891", month: "2026-05", supplier: "DVL", client: "Mercado Central", city: "Juiz de Fora", region: "JF", weight: 420, goodsValue: 14800, freight: 592, cargoOrder: "CG-DEMO-001", status: "Em rota", routeId: "r1", driverId: "m1", vehicleId: "v1", occurrences: [] },
    { id: "n2", number: "45892", month: "2026-05", supplier: "DANONE", client: "Padaria Real", city: "Juiz de Fora", region: "JF", weight: 260, goodsValue: 7900, freight: 234, cargoOrder: "CG-DEMO-001", status: "Entregue", routeId: "r1", driverId: "m1", vehicleId: "v1", occurrences: [{ type: "Entregue", note: "Recebido por Ana.", at: "2026-05-20 09:41" }] },
    { id: "n3", number: "77210", month: "2026-05", supplier: "CANTO DE MINAS", client: "Super Mais", city: "Ubá", region: "INT", weight: 610, goodsValue: 18300, freight: 915, cargoOrder: "CG-DEMO-002", status: "Local fechado", routeId: "r2", driverId: "m2", vehicleId: "v2", occurrences: [{ type: "Local fechado", note: "Chegada 12:20, loja fechada.", at: "2026-05-20 12:24" }] },
    { id: "n4", number: "77211", month: "2026-05", supplier: "VIGOR", client: "Comercial Avenida", city: "Rio Pomba", region: "INT", weight: 380, goodsValue: 12100, freight: 646, cargoOrder: "CG-DEMO-002", status: "Em rota", routeId: "r2", driverId: "m2", vehicleId: "v2", occurrences: [] },
    { id: "n5", number: "33319", month: "2026-04", supplier: "NATURAL ONE", client: "Empório Saúde", city: "Barbacena", region: "INT", weight: 210, goodsValue: 6400, freight: 189, cargoOrder: "OC-DEMO-003", status: "Devolução parcial", routeId: "r3", driverId: "m3", vehicleId: "v3", occurrences: [{ type: "Devolução parcial", note: "Cliente devolveu 2 volumes avariados.", at: "2026-05-19 15:02" }] },
    { id: "n6", number: "33320", month: "2026-04", supplier: "DVL", client: "Rede Popular", city: "Santos Dumont", region: "INT", weight: 510, goodsValue: 16900, freight: 1098.5, cargoOrder: "OC-DEMO-003", status: "Entregue", routeId: "r3", driverId: "m3", vehicleId: "v3", occurrences: [{ type: "Entregue", note: "Entrega completa.", at: "2026-05-19 10:13" }] },
    { id: "n7", number: "99001", month: "2026-05", supplier: "ITA", client: "Mercearia Norte", city: "Juiz de Fora", region: "JF", weight: 190, goodsValue: 4100, freight: 247, cargoOrder: "", status: "Recebida", routeId: "", driverId: "", vehicleId: "", occurrences: [] }
  ],
  freightRules: structuredClone(defaultFreightRules),
  routeCostRules: structuredClone(defaultRouteCostRules),
  routeCostSettings: structuredClone(defaultRouteCostSettings),
  xmlRules: structuredClone(defaultXmlRules),
  holidays: structuredClone(defaultHolidays),
  occurrenceBilling: {},
  pickingDraft: [],
  pickingProgress: {},
  pickingJobs: [],
  activePickingJobId: "",
  driverLocations: {},
  expenseProofs: [],
  mobilePickingProgress: {},
  boardingChecks: {}
};

const emptyData = {
  drivers: [],
  vehicles: [],
  helpers: [],
  routes: [],
  invoices: [],
  products: {},
  supplierProfiles: {},
  freightRules: structuredClone(defaultFreightRules),
  routeCostRules: structuredClone(defaultRouteCostRules),
  routeCostSettings: structuredClone(defaultRouteCostSettings),
  xmlRules: structuredClone(defaultXmlRules),
  holidays: structuredClone(defaultHolidays),
  occurrenceBilling: {},
  pickingDraft: [],
  pickingProgress: {},
  pickingJobs: [],
  activePickingJobId: "",
  driverLocations: {},
  expenseProofs: []
};

let state = loadState();
let currentSession = null;
let selectedRouteId = state.routes[0]?.id || "";
let selectedCargoOrder = "";
let cargoOrderDetailFilter = "all";
let activeCanhotoInvoiceId = "";
let activeCanhotoField = "canhoto";
let pendingRouteDraft = null;
let pendingClientPrompt = null;
let selectedInvoiceIdsForRoute = new Set();
let selectedBillingOrders = new Set();
let routeBuilderSubmitting = false;
let expandedOperationalDrivers = new Set();
let expandedOperationalReturns = new Set();
let lastBillingHtml = "";
let collectorInvoiceListOpen = false;
let driverLocationWatchId = null;
let pendingXmlFolderFiles = [];
let draggedMenuView = "";
let collectorCameraStream = null;
let collectorCameraTimer = null;
let collectorLastCameraCode = "";
let collectorLastCameraAt = 0;
let mobilePickingCameraStream = null;
let mobilePickingCameraTimer = null;
let mobileMode = localStorage.getItem("tpklog.mobileMode.v1") || "rota";
const tableSorts = {
  nfs: { key: "number", dir: 1 },
  vehiclePerformance: { key: "result", dir: -1 },
  financeSuppliers: { key: "revenue", dir: -1 },
  financeCities: { key: "revenue", dir: -1 },
  operationalSuppliers: { key: "result", dir: -1 },
  operationalDrivers: { key: "result", dir: -1 },
  operationalReturns: { key: "weight", dir: -1 },
  products: { key: "name", dir: 1 },
  cargoOrders: { key: "cargoOrder", dir: 1 },
  cargoOrderInvoices: { key: "number", dir: 1 },
  routes: { key: "date", dir: -1 },
  freightRules: { key: "supplier", dir: 1 },
  routeCostRules: { key: "vehicleType", dir: 1 },
  xmlRules: { key: "supplier", dir: 1 },
  holidays: { key: "date", dir: 1 },
  occurrences: { key: "number", dir: 1 },
  productLookup: { key: "number", dir: 1 },
  picking: { key: "supplier", dir: 1 },
  tower: { key: "date", dir: -1 }
};

const roleConfig = {
  gerencial: {
    defaultView: "dashboard",
    allowedViews: null,
    label: "Gerencial"
  },
  motorista: {
    defaultView: "mobile",
    allowedViews: new Set(["mobile"]),
    label: "Motorista"
  },
  coletor: {
    defaultView: "picking",
    allowedViews: new Set(["picking"]),
    label: "Coletor"
  }
};

function loadState() {
  const saved = localStorage.getItem(STORAGE_KEY);
  return normalizeState(saved ? JSON.parse(saved) : structuredClone(demoData));
}

function normalizeState(data) {
  const xmlRules = normalizeXmlRules(data.xmlRules);
  const normalized = {
    drivers: data.drivers || [],
    vehicles: data.vehicles || [],
    helpers: data.helpers || [],
    routes: data.routes || [],
    invoices: data.invoices || [],
    products: data.products || {},
    supplierProfiles: data.supplierProfiles || {},
    freightRules: normalizeFreightRules(data.freightRules),
    routeCostRules: normalizeRouteCostRules(data.routeCostRules),
    routeCostSettings: {
      ...defaultRouteCostSettings,
      ...(data.routeCostSettings || {})
    },
    xmlRules,
    holidays: normalizeHolidays(data.holidays),
    occurrenceBilling: data.occurrenceBilling || {},
    pickingDraft: data.pickingDraft || [],
    pickingProgress: data.pickingProgress || {},
    pickingJobs: Array.isArray(data.pickingJobs) ? data.pickingJobs : [],
    activePickingJobId: data.activePickingJobId || "",
    driverLocations: data.driverLocations || {},
    expenseProofs: data.expenseProofs || [],
    mobilePickingProgress: data.mobilePickingProgress || {},
    boardingChecks: data.boardingChecks || {}
  };
  if (!normalized.pickingJobs.length && normalized.pickingDraft.length) {
    normalized.pickingJobs = [{
      id: "pick-legacy",
      name: "Picking atual",
      source: "Legado",
      invoiceIds: normalized.pickingDraft,
      progress: normalized.pickingProgress || {},
      status: "Aberto",
      createdAt: new Date().toLocaleString("pt-BR")
    }];
    normalized.activePickingJobId = "pick-legacy";
  }
  normalized.pickingJobs = normalized.pickingJobs.map(job => ({
    id: job.id || `pick-${Date.now()}-${Math.random().toString(16).slice(2)}`,
    name: job.name || "Picking sem nome",
    source: job.source || "",
    invoiceIds: [...new Set(job.invoiceIds || [])],
    progress: job.progress || {},
    status: job.status || "Aberto",
    createdAt: job.createdAt || ""
  }));
  if (normalized.activePickingJobId && !normalized.pickingJobs.some(job => job.id === normalized.activePickingJobId)) {
    normalized.activePickingJobId = normalized.pickingJobs[0]?.id || "";
  }
  if (!normalized.activePickingJobId && normalized.pickingJobs.length) {
    normalized.activePickingJobId = normalized.pickingJobs[0].id;
  }
  activeFreightRules = normalized.freightRules;
  activeXmlRules = normalized.xmlRules;
  normalized.drivers = normalized.drivers.map(driver => ({
    ...driver,
    address: driver.address || "",
    cpf: driver.cpf || "",
    nickname: driver.nickname || driver.apelido || "",
    license: driver.license || "",
    licenseFile: driver.licenseFile || null,
    residenceFile: driver.residenceFile || null
  }));
  normalized.vehicles = normalized.vehicles.map(vehicle => ({
    ...vehicle,
    name: vehicle.name || vehicle.nickname || "",
    type: vehicle.type || vehicleTypeFromModel(vehicle.model || ""),
    capacity: vehicle.capacity || "",
    refrigerated: Boolean(vehicle.refrigerated),
    frozen: Boolean(vehicle.frozen),
    dry: vehicle.dry !== false,
    vehicleDoc: vehicle.vehicleDoc || null,
    anttDoc: vehicle.anttDoc || null
  }));
  normalized.helpers = normalized.helpers.map(helper => ({
    ...helper,
    cpf: helper.cpf || "",
    phone: helper.phone || ""
  }));
  normalized.routes = normalized.routes.map(route => ({
    ...route,
    predictedCost: Number(route.predictedCost ?? route.cost ?? 0) || 0,
    actualCost: Number(route.actualCost ?? 0) || 0,
    estimatedKm: Number(route.estimatedKm ?? 0) || 0,
    toll: Number(route.toll ?? 0) || 0,
    meal: Number(route.meal ?? 0) || 0,
    overnight: Boolean(route.overnight),
    helperName: route.helperName || "",
    observation: route.observation || "",
    loadType: route.loadType || "seco",
    vehicleType: route.vehicleType || normalized.vehicles.find(vehicle => vehicle.id === route.vehicleId)?.type || vehicleTypeFromModel((normalized.vehicles.find(vehicle => vehicle.id === route.vehicleId)?.model) || "")
  }));
  normalized.invoices = normalized.invoices.map(invoice => {
    const xmlInvoice = parseStoredInvoiceXml(invoice);
    const merged = {
      ...xmlInvoice,
      ...invoice,
      occurrences: invoice.occurrences || [],
      canhoto: invoice.canhoto || null,
      partialReturnProof: invoice.partialReturnProof || null,
      statusPhotos: Array.isArray(invoice.statusPhotos) ? invoice.statusPhotos : [],
      statusMode: invoice.statusMode || xmlInvoice.statusMode || "",
      xml: invoice.xml || xmlInvoice.xml || null,
      accessKey: invoice.accessKey || xmlInvoice.accessKey || "",
      serie: invoice.serie || xmlInvoice.serie || "",
      issuedAt: invoice.issuedAt || xmlInvoice.issuedAt || "",
      supplierName: invoice.supplierName || xmlInvoice.supplierName || invoice.supplier || "",
      supplierCnpj: invoice.supplierCnpj || xmlInvoice.supplierCnpj || "",
      clientCnpj: invoice.clientCnpj || xmlInvoice.clientCnpj || "",
      clientPhone: invoice.clientPhone || xmlInvoice.clientPhone || "",
      clientEmail: invoice.clientEmail || xmlInvoice.clientEmail || "",
      clientCode: invoice.clientCode || xmlInvoice.clientCode || "",
      address: invoice.address || xmlInvoice.address || "",
      district: invoice.district || xmlInvoice.district || "",
      uf: invoice.uf || xmlInvoice.uf || "",
      seller: invoice.seller || xmlInvoice.seller || "",
      cargoOrder: invoice.cargoOrder || xmlInvoice.cargoOrder || "",
      orderNumber: invoice.orderNumber || xmlInvoice.orderNumber || "",
      newInvoiceNumber: invoice.newInvoiceNumber || "",
      lastRouteId: invoice.lastRouteId || "",
      lastDriverId: invoice.lastDriverId || "",
      lastVehicleId: invoice.lastVehicleId || "",
      notes: invoice.notes || xmlInvoice.notes || "",
      products: invoice.products?.length ? invoice.products : (xmlInvoice.products || [])
    };
    merged.insertedAt = invoice.insertedAt || invoice.createdAt || invoice.xml?.importedAt || xmlInvoice.insertedAt || new Date().toLocaleString("pt-BR");
    const normalizedInvoice = {
      ...merged,
      freight: calcFreight(merged.supplier, merged.region, merged.weight, merged.goodsValue)
    };
    const attachmentStatus = normalizedInvoice.canhoto && normalizedInvoice.partialReturnProof
      ? "Entrega parcial"
      : (normalizedInvoice.canhoto ? "Entregue" : "");
    if (attachmentStatus && normalizedInvoice.statusMode !== "manual") {
      normalizedInvoice.status = attachmentStatus;
      normalizedInvoice.statusMode = "auto";
    }
    return normalizedInvoice;
  });
  return normalized;
}

function parseStoredInvoiceXml(invoice) {
  if (!invoice?.xml?.text) return {};
  try {
    return parseNfeXml(invoice.xml.text, invoice.xml.name || `NF-${invoice.number}.xml`);
  } catch {
    return {};
  }
}

function markStateChanged() {
  state.meta = state.meta || {};
  state.meta.updatedAt = new Date().toISOString();
}

function saveState() {
  markStateChanged();
  if ((state.invoices || []).length <= MAX_LOCAL_CACHE_INVOICES) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
      saveStateToIndexedDb(state);
    } catch (error) {
      console.warn("Não foi possível atualizar o cache local do navegador.", error);
      saveStateToIndexedDb(state);
      setSyncStatus("Online sem cache local", "Os dados serão enviados ao Supabase; anexos grandes ficam no Storage.");
    }
  } else {
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch (error) {
      console.warn("Não foi possível limpar cache local antigo.", error);
    }
    saveStateToIndexedDb(state);
    setSyncStatus("Base grande", "Cache local pausado para não travar o navegador; salvando no Supabase.");
  }
  scheduleCloudSave();
}

function openLocalDb() {
  return new Promise((resolve, reject) => {
    if (!("indexedDB" in window)) {
      reject(new Error("IndexedDB indisponível"));
      return;
    }
    const request = indexedDB.open("tpklog-local-cache", 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore("state");
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function saveStateToIndexedDb(nextState) {
  try {
    const db = await openLocalDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction("state", "readwrite");
      tx.objectStore("state").put(nextState, STORAGE_KEY);
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch (error) {
    console.warn("Não foi possível salvar cache local grande.", error);
  }
}

async function loadStateFromIndexedDb() {
  try {
    const db = await openLocalDb();
    const value = await new Promise((resolve, reject) => {
      const tx = db.transaction("state", "readonly");
      const request = tx.objectStore("state").get(STORAGE_KEY);
      request.onsuccess = () => resolve(request.result || null);
      request.onerror = () => reject(request.error);
    });
    db.close();
    return value;
  } catch (error) {
    console.warn("Não foi possível carregar cache local grande.", error);
    return null;
  }
}

function supabaseHeaders(extra = {}) {
  return {
    apikey: SUPABASE_PUBLISHABLE_KEY,
    Authorization: `Bearer ${SUPABASE_PUBLISHABLE_KEY}`,
    "Content-Type": "application/json",
    ...extra
  };
}

function supabaseAuthHeaders(extra = {}) {
  return {
    apikey: SUPABASE_PUBLISHABLE_KEY,
    Authorization: `Bearer ${SUPABASE_PUBLISHABLE_KEY}`,
    ...extra
  };
}

function setSyncStatus(title, detail = "") {
  const status = document.querySelector("#syncStatus");
  const info = document.querySelector("#syncDetail");
  if (status) status.textContent = title;
  if (info) info.textContent = detail;
}

function shouldDropLargeCloudString(value, key = "") {
  if (typeof value !== "string") return false;
  const lowerKey = key.toLowerCase();
  if (value.startsWith("data:") && value.length > 180000) return true;
  if (value.length > 80000 && /<\??xml|<nfeproc|<nfe|<procnfe/i.test(value)) return true;
  return value.length > 180000 && ["text", "rawxml", "xmltext", "dataurl", "base64", "content"].includes(lowerKey);
}

function sanitizeStateForCloud(value, key = "") {
  if (shouldDropLargeCloudString(value, key)) return "";
  if (!value || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map(item => sanitizeStateForCloud(item, key));
  const output = {};
  Object.entries(value).forEach(([childKey, childValue]) => {
    output[childKey] = sanitizeStateForCloud(childValue, childKey);
  });
  return output;
}

function stateForCloud() {
  const cleanState = sanitizeStateForCloud(state);
  cleanState.meta = {
    ...(cleanState.meta || {}),
    savedAt: new Date().toISOString(),
    cloudPayload: "sanitized-large-files"
  };
  return cleanState;
}

function scheduleCloudSave(delay = 350) {
  if (applyingRemoteState || !SUPABASE_URL || !SUPABASE_PUBLISHABLE_KEY) return;
  window.clearTimeout(cloudSaveTimer);
  cloudSaveTimer = window.setTimeout(() => {
    void saveStateToSupabase();
  }, delay);
}

async function saveStateToSupabase() {
  if (applyingRemoteState || !SUPABASE_URL || !SUPABASE_PUBLISHABLE_KEY) return false;

  if (cloudSavePromise) {
    cloudSaveAgain = true;
    return cloudSavePromise;
  }

  cloudSavePromise = (async () => {
    let savedOk = false;
    do {
      cloudSaveAgain = false;
      try {
        setSyncStatus("Sincronizando...", "Enviando dados para o Supabase");
        const response = await fetch(`${SUPABASE_URL}/rest/v1/${SUPABASE_STATE_TABLE}?on_conflict=id`, {
          method: "POST",
          headers: supabaseHeaders({ Prefer: "resolution=merge-duplicates,return=representation" }),
          body: JSON.stringify({
            id: SUPABASE_STATE_ID,
            data: stateForCloud(),
            updated_at: new Date().toISOString()
          })
        });
        if (!response.ok) throw new Error(await response.text());
        const [saved] = await response.json();
        lastRemoteUpdatedAt = saved?.updated_at || new Date().toISOString();
        setSyncStatus("Online", `Salvo em ${new Date().toLocaleTimeString("pt-BR")}`);
        savedOk = true;
      } catch (error) {
        setSyncStatus("Offline/local", "Não consegui confirmar o salvamento no Supabase");
        console.warn("Falha ao salvar no Supabase", error);
        savedOk = false;
      }
    } while (cloudSaveAgain && savedOk);
    return savedOk;
  })().finally(() => {
    cloudSavePromise = null;
  });

  return cloudSavePromise;
}

function saveStateCritical(label = "Salvando agora...") {
  if (applyingRemoteState) return Promise.resolve(false);
  window.clearTimeout(cloudSaveTimer);
  setSyncStatus("Sincronizando...", label);
  return saveStateToSupabase();
}

async function loadStateFromSupabase() {
  if (!SUPABASE_URL || !SUPABASE_PUBLISHABLE_KEY) return;
  try {
    setSyncStatus("Conectando...", "Buscando dados online");
    const response = await fetch(`${SUPABASE_URL}/rest/v1/${SUPABASE_STATE_TABLE}?id=eq.${encodeURIComponent(SUPABASE_STATE_ID)}&select=*`, {
      headers: supabaseHeaders()
    });
    if (!response.ok) throw new Error(await response.text());
    const rows = await response.json();
    if (!rows.length) {
      setSyncStatus("Online", "Primeiro acesso: salvando base atual");
      await saveStateToSupabase();
      return;
    }
    const remote = rows[0];
    const remoteData = remote.data || {};
    if (!Object.keys(remoteData).length || (!remoteData.invoices && !remoteData.routes && !remoteData.products)) {
      setSyncStatus("Online", "Base online vazia: enviando dados deste computador");
      await saveStateToSupabase();
      return;
    }
    const previousRouteId = selectedRouteId;
    lastRemoteUpdatedAt = remote.updated_at || "";
    applyingRemoteState = true;
    state = normalizeState(remoteData);
    if ((state.invoices || []).length <= MAX_LOCAL_CACHE_INVOICES) {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } else {
      try {
        localStorage.removeItem(STORAGE_KEY);
      } catch (error) {
        console.warn("Não foi possível limpar cache local antigo.", error);
      }
    }
    saveStateToIndexedDb(state);
    selectedRouteId = state.routes.some(route => route.id === previousRouteId) ? previousRouteId : (state.routes[0]?.id || "");
    selectedCargoOrder = "";
    selectedBillingOrders.clear();
    refreshFilters();
    render();
    setSyncStatus("Online", `Base carregada: ${new Date(lastRemoteUpdatedAt).toLocaleString("pt-BR")}`);
  } catch (error) {
    setSyncStatus("Offline/local", "Cole o SQL no Supabase para ativar o online");
    console.warn("Falha ao carregar Supabase", error);
  } finally {
    applyingRemoteState = false;
  }
}

async function checkRemoteStateUpdates() {
  if (applyingRemoteState || !SUPABASE_URL || !SUPABASE_PUBLISHABLE_KEY || !lastRemoteUpdatedAt) return;
  try {
    const response = await fetch(`${SUPABASE_URL}/rest/v1/${SUPABASE_STATE_TABLE}?id=eq.${encodeURIComponent(SUPABASE_STATE_ID)}&select=updated_at`, {
      headers: supabaseHeaders()
    });
    if (!response.ok) return;
    const rows = await response.json();
    const remoteUpdatedAt = rows[0]?.updated_at || "";
    if (remoteUpdatedAt && remoteUpdatedAt !== lastRemoteUpdatedAt) {
      await loadStateFromSupabase();
    }
  } catch (error) {
    console.warn("Não foi possível checar atualização remota.", error);
  }
}

function refreshRemoteForView(viewId) {
  const onlineViews = new Set(["dashboard", "financeiro", "operacional", "torre", "nfs", "ordens", "rotas", "picking", "faturas", "mobile"]);
  if (!onlineViews.has(viewId) || applyingRemoteState || !SUPABASE_URL || !SUPABASE_PUBLISHABLE_KEY) return;
  const now = Date.now();
  if (now - lastForcedRemoteLoadAt < 5000) return;
  lastForcedRemoteLoadAt = now;
  if (lastRemoteUpdatedAt) void checkRemoteStateUpdates();
  else void loadStateFromSupabase();
}

function exportBackup() {
  const payload = {
    app: "TPKLOG",
    version: "uso-imediato",
    exportedAt: new Date().toISOString(),
    state
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `TPKLOG-backup-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 500);
  showToast("Backup baixado. Leve esse JSON junto com o ZIP para outro computador.");
}

async function importBackup(file) {
  if (!file) return;
  const text = await readFileAsText(file);
  const parsed = JSON.parse(text);
  const nextState = parsed.state || parsed;
  state = normalizeState(nextState);
  selectedRouteId = state.routes[0]?.id || "";
  selectedCargoOrder = "";
  saveState();
  refreshFilters();
  render();
  showToast("Backup importado com sucesso.");
}

function money(value) {
  return (value || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

function parsePtNumber(value) {
  if (value === null || value === undefined || value === "") return 0;
  const normalized = value.toString().replace("R$", "").replace(/\s/g, "").trim();
  if (!normalized) return 0;
  const numberText = normalized.includes(",") && normalized.includes(".")
    ? normalized.replace(/\./g, "").replace(",", ".")
    : normalized.replace(",", ".");
  return Number(numberText) || 0;
}

function kg(value) {
  return `${(value || 0).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} kg`;
}

function esc(value) {
  return (value ?? "").toString()
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function onlyDigits(value) {
  return (value || "").toString().replace(/\D/g, "");
}

function showToast(message, type = "success") {
  const toast = document.querySelector("#toast");
  toast.textContent = message;
  toast.className = `toast ${type === "success" ? "" : type}`;
  window.clearTimeout(showToast.timer);
  showToast.timer = window.setTimeout(() => {
    toast.classList.add("hidden");
  }, 7000);
}

function byId(list, id) {
  return list.find(item => item.id === id);
}

function routeOf(invoice) {
  return byId(state.routes, invoice.routeId);
}

function driverOf(id) {
  return byId(state.drivers, id);
}

function driverLabel(driver) {
  if (!driver) return "Sem motorista";
  return driver.nickname ? `${driver.nickname} - ${driver.name || ""}`.trim() : (driver.name || "Sem motorista");
}

function vehicleOf(id) {
  return byId(state.vehicles, id);
}

function vehicleLabel(vehicle) {
  if (!vehicle) return "Sem veículo";
  const main = vehicle.name || vehicle.nickname || vehicle.plate || "Sem placa";
  const details = [vehicle.plate && vehicle.plate !== main ? vehicle.plate : "", vehicle.model || vehicleTypeLabel(vehicle.type || "")].filter(Boolean);
  return details.length ? `${main} - ${details.join(" - ")}` : main;
}

function normalizeFreightRules(rules = defaultFreightRules) {
  const base = Array.isArray(rules) && rules.length ? rules : defaultFreightRules;
  return base.map((rule, index) => ({
    id: rule.id || `rule-${Date.now()}-${index}`,
    supplier: (rule.supplier || "PADRÃO").toString().trim().toUpperCase(),
    region: ["JF", "INT", "TODOS"].includes(rule.region) ? rule.region : "TODOS",
    basis: ["percentGoods", "perKg", "fixed"].includes(rule.basis) ? rule.basis : "perKg",
    value: Number(rule.value) || 0,
    active: rule.active !== false,
    note: rule.note || ""
  }));
}

function normalizeRouteCostRules(rules = defaultRouteCostRules) {
  const base = Array.isArray(rules) && rules.length ? rules : defaultRouteCostRules;
  return base.map((rule, index) => ({
    id: rule.id || `route-cost-${Date.now()}-${index}`,
    vehicleType: ["utilitario", "van", "caminhao34"].includes(rule.vehicleType) ? rule.vehicleType : "utilitario",
    loadType: ["seco", "refrigerado"].includes(rule.loadType) ? rule.loadType : "seco",
    daily: Number(rule.daily) || 0,
    kmRate: Number(rule.kmRate) || 0,
    jfDaily: Number(rule.jfDaily) || Number(rule.daily) || 0,
    active: rule.active !== false
  }));
}

function normalizeXmlRules(rules = defaultXmlRules) {
  const base = Array.isArray(rules) && rules.length ? rules : defaultXmlRules;
  return base.map((rule, index) => ({
    id: rule.id || `xml-rule-${Date.now()}-${index}`,
    field: ["cargoOrder", "orderNumber", "seller", "clientCode"].includes(rule.field) ? rule.field : "cargoOrder",
    supplier: (rule.supplier || "TODOS").toString().trim().toUpperCase(),
    mode: ["afterMarker", "regex", "manual"].includes(rule.mode) ? rule.mode : "afterMarker",
    marker: rule.marker || "",
    fallbackRegex: rule.fallbackRegex || "",
    missingAction: ["manual", "unknown", "ignore"].includes(rule.missingAction) ? rule.missingAction : "ignore",
    active: rule.active !== false
  }));
}

function normalizeHolidays(holidays = defaultHolidays) {
  const base = Array.isArray(holidays) && holidays.length ? holidays : defaultHolidays;
  const byKey = {};
  [...defaultHolidays, ...base].forEach((holiday, index) => {
    const date = (holiday.date || "").toString().slice(0, 10);
    if (!date) return;
    const city = (holiday.city || "NACIONAL").toString().trim().toUpperCase();
    const name = holiday.name || "Feriado";
    const key = `${date}|${normalizeText(city)}|${normalizeText(name)}`;
    byKey[key] = {
      id: holiday.id || `holiday-${Date.now()}-${index}`,
      date,
      city,
      name,
      type: (holiday.type || "MUNICIPAL").toString().trim().toUpperCase()
    };
  });
  return Object.values(byKey);
}

function xmlFieldLabel(field) {
  return {
    cargoOrder: "Ordem de carga",
    orderNumber: "Número do pedido",
    seller: "Vendedor",
    clientCode: "Código do cliente"
  }[field] || field;
}

function xmlModeLabel(mode) {
  return {
    afterMarker: "Após marcador",
    regex: "Expressão regular",
    manual: "Manual"
  }[mode] || mode;
}

function xmlMissingActionLabel(action) {
  return {
    manual: "Usar manual ou ordem não informada",
    unknown: "Ordem não informada",
    ignore: "Deixar em branco"
  }[action] || action;
}

function vehicleTypeLabel(value) {
  if (value === "vuc") return "VUC";
  if (value === "van") return "Van 1500kg";
  if (value === "caminhao34") return "Caminhão 3/4 3500kg";
  if (value === "truck") return "Caminhão truck";
  if (value === "toco") return "Caminhão toco";
  return "Utilitário até 650kg";
}

function loadTypeLabel(value) {
  return value === "refrigerado" ? "Refrigerado e congelado" : "Seco/térmico";
}

function vehicleTypeFromModel(model) {
  const text = normalizeText(model);
  if (text.includes("VUC")) return "vuc";
  if (text.includes("VAN")) return "van";
  if (text.includes("TRUCK")) return "truck";
  if (text.includes("TOCO")) return "toco";
  if (text.includes("3/4") || text.includes("3 4") || text.includes("CAMINHAO")) return "caminhao34";
  return "utilitario";
}

function routeCostVehicleType(type) {
  if (type === "vuc" || type === "van") return "van";
  if (["caminhao34", "truck", "toco"].includes(type)) return "caminhao34";
  return "utilitario";
}

function displayDate(value) {
  if (!value) return "";
  const raw = value.toString().trim();
  const match = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (match) return `${match[3]}/${match[2]}/${match[1]}`;
  const date = parseTimelineDate(raw);
  return date ? date.toLocaleDateString("pt-BR") : raw;
}

function todayDateKey() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

function dateKeyFromAny(value) {
  if (!value) return "";
  const raw = value.toString().trim();
  let match = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (match) return `${match[1]}-${match[2]}-${match[3]}`;
  match = raw.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{2,4})/);
  if (match) {
    const year = match[3].length === 2 ? `20${match[3]}` : match[3];
    return `${year}-${match[2].padStart(2, "0")}-${match[1].padStart(2, "0")}`;
  }
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return "";
  return parsed.toISOString().slice(0, 10);
}

function invoiceDateKey(invoice) {
  return dateKeyFromAny(invoice.insertedAt || invoice.issuedAt || invoice.xml?.importedAt || "");
}

function findRouteCostRule(vehicleType, loadType) {
  const costType = routeCostVehicleType(vehicleType);
  return normalizeRouteCostRules(state.routeCostRules)
    .find(rule => rule.active && rule.vehicleType === costType && rule.loadType === loadType)
    || normalizeRouteCostRules(defaultRouteCostRules).find(rule => rule.vehicleType === costType && rule.loadType === loadType)
    || normalizeRouteCostRules(defaultRouteCostRules)[0];
}

function routeCost(route) {
  const actual = Number(route.actualCost) || 0;
  if (actual > 0) return actual;
  return Number(route.predictedCost ?? route.cost ?? 0) || 0;
}

function routeCostSource(route) {
  return (Number(route.actualCost) || 0) > 0 ? "real" : "previsto";
}

function calculatePredictedRouteCost(values) {
  const vehicleType = values.vehicleType || vehicleTypeFromModel(vehicleOf(values.vehicleId)?.model || "");
  const loadType = values.loadType || "seco";
  const estimatedKm = Number(values.estimatedKm) || 0;
  const toll = Number(values.toll) || 0;
  const meal = Number(values.meal) || 0;
  const helperCost = Number(state.routeCostSettings?.helperCost ?? defaultRouteCostSettings.helperCost) || 0;
  const overnightCost = values.overnight ? (Number(state.routeCostSettings?.overnightCost ?? defaultRouteCostSettings.overnightCost) || 0) : 0;
  const rule = findRouteCostRule(vehicleType, loadType);
  const daily = estimatedKm > 0 && estimatedKm <= 80 ? rule.jfDaily : rule.daily;
  return daily + (estimatedKm * rule.kmRate) + helperCost + toll + meal + overnightCost;
}

function calcFreight(supplier, region, weight, goodsValue, rules = activeFreightRules) {
  const rule = findFreightRule(supplier, region, rules);
  const cleanWeight = Number(weight) || 0;
  const cleanGoodsValue = Number(goodsValue) || 0;
  if (!rule) return 0;
  if (rule.basis === "percentGoods") return cleanGoodsValue * ((Number(rule.value) || 0) / 100);
  if (rule.basis === "fixed") return Number(rule.value) || 0;
  return cleanWeight * (Number(rule.value) || 0);
}

function findFreightRule(supplier, region, rules = activeFreightRules) {
  const supplierKey = normalizeText(supplier);
  const regionKey = region || "TODOS";
  return normalizeFreightRules(rules)
    .filter(rule => freightRuleMatches(rule, supplierKey, regionKey))
    .sort((a, b) => freightRuleScore(b, supplierKey, regionKey) - freightRuleScore(a, supplierKey, regionKey))[0] || null;
}

function freightRuleMatches(rule, supplierKey, regionKey) {
  if (!rule.active) return false;
  const ruleRegion = rule.region || "TODOS";
  if (ruleRegion !== "TODOS" && ruleRegion !== regionKey) return false;
  const ruleSupplier = normalizeText(rule.supplier || "PADRÃO");
  if (ruleSupplier === "PADRAO" || ruleSupplier === "TODOS") return true;
  if (!supplierKey) return false;
  return supplierKey === ruleSupplier || supplierKey.includes(ruleSupplier) || ruleSupplier.includes(supplierKey);
}

function freightRuleScore(rule, supplierKey, regionKey) {
  const ruleSupplier = normalizeText(rule.supplier || "PADRÃO");
  const supplierScore = ruleSupplier === "PADRAO" || ruleSupplier === "TODOS" ? 0 : (supplierKey === ruleSupplier ? 30 : 20);
  const regionScore = rule.region === regionKey ? 10 : 0;
  return supplierScore + regionScore;
}

function recalculateAllFreights() {
  state.invoices.forEach(invoice => {
    invoice.freight = calcFreight(invoice.supplier, invoice.region, invoice.weight, invoice.goodsValue);
  });
}

function determineRegion(city) {
  const normalized = normalizeText(city);
  return normalized.includes("JUIZ DE FORA") || normalized === "JF" ? "JF" : "INT";
}

function simplifySupplier(name) {
  const normalized = normalizeText(name);
  if (normalized === "PLF" || normalized.includes("PLF")) return "DANONE";
  if (normalized.includes("ITA")) return "ITA";
  if (normalized.includes("DEC")) return "DEC";
  if (normalized.includes("DVL")) return "DVL";
  if (normalized.includes("DANONE")) return "DANONE";
  if (normalized.includes("NATURAL")) return "NATURAL ONE";
  if (normalized.includes("NUTRICIA")) return "NUTRICIA";
  if (normalized.includes("MEDICAL")) return "MEDICAL";
  if (normalized.includes("VIGOR")) return "VIGOR";
  if (normalized.includes("CANTO")) return "CANTO DE MINAS";
  return normalized.split(" ")[0] || "S/INFO";
}

function filteredInvoices() {
  const period = document.querySelector("#periodFilter").value;
  const startDate = document.querySelector("#startDateFilter")?.value || "";
  const endDate = document.querySelector("#endDateFilter")?.value || "";
  const nfNumber = document.querySelector("#nfFilter").value.trim().toLowerCase();
  const clientName = normalizeText(document.querySelector("#clientFilter")?.value || "");
  const cargoOrder = normalizeText(document.querySelector("#cargoOrderFilter").value);
  const supplier = document.querySelector("#supplierFilter").value;
  const status = document.querySelector("#statusFilter").value;
  const driver = document.querySelector("#driverFilter").value;
  const city = document.querySelector("#cityFilter")?.value || "todos";
  const district = document.querySelector("#districtFilter")?.value || "todos";

  return state.invoices.filter(invoice => {
    const dateKey = invoiceDateKey(invoice);
    return (period === "todos" || invoice.month === period)
      && (!startDate || (dateKey && dateKey >= startDate))
      && (!endDate || (dateKey && dateKey <= endDate))
      && (!nfNumber || invoice.number.toLowerCase().includes(nfNumber))
      && (!clientName || normalizeText(invoice.client).includes(clientName))
      && (!cargoOrder || normalizeText(invoice.cargoOrder).includes(cargoOrder))
      && (supplier === "todos" || invoice.supplier === supplier)
      && (status === "todos" || invoice.status === status)
      && (driver === "todos" || invoice.driverId === driver)
      && (city === "todos" || invoice.city === city)
      && (district === "todos" || (invoice.district || "Sem bairro") === district);
  });
}

function hasActiveInvoiceFilter() {
  return (document.querySelector("#periodFilter")?.value || "todos") !== "todos"
    || Boolean(document.querySelector("#startDateFilter")?.value)
    || Boolean(document.querySelector("#endDateFilter")?.value)
    || Boolean(document.querySelector("#nfFilter")?.value.trim())
    || Boolean(document.querySelector("#clientFilter")?.value.trim())
    || Boolean(document.querySelector("#cargoOrderFilter")?.value.trim())
    || (document.querySelector("#supplierFilter")?.value || "todos") !== "todos"
    || (document.querySelector("#statusFilter")?.value || "todos") !== "todos"
    || (document.querySelector("#driverFilter")?.value || "todos") !== "todos"
    || (document.querySelector("#cityFilter")?.value || "todos") !== "todos"
    || (document.querySelector("#districtFilter")?.value || "todos") !== "todos";
}

function invoicesForExport() {
  if (selectedInvoiceIdsForRoute.size > 0) {
    return state.invoices.filter(invoice => selectedInvoiceIdsForRoute.has(invoice.id));
  }
  if (!hasActiveInvoiceFilter()) {
    showToast("Marque as NFs que deseja exportar ou aplique um filtro antes de gerar a planilha.", "warn");
    return [];
  }
  return filteredInvoices();
}

function totals(invoices = filteredInvoices()) {
  const revenue = invoices.reduce((sum, invoice) => sum + invoice.freight, 0);
  const activeRoutes = new Set(invoices.map(invoice => invoice.routeId).filter(Boolean));
  const cost = [...activeRoutes].reduce((sum, routeId) => {
    const route = byId(state.routes, routeId);
    return sum + (route ? routeCost(route) : 0);
  }, 0);
  const delivered = invoices.filter(invoice => invoice.status === "Entregue").length;
  const issues = invoices.filter(invoice => issueStatuses.has(invoice.status)).length;

  return {
    nfs: invoices.length,
    revenue,
    cost,
    result: revenue - cost,
    weight: invoices.reduce((sum, invoice) => sum + invoice.weight, 0),
    delivered,
    issues,
    inRoute: invoices.filter(invoice => invoice.status === "Em rota").length
  };
}

function statusClass(status) {
  if (status === "Entregue") return "good";
  if (issueStatuses.has(status)) return "danger";
  if (status === "Em rota" || status === "Aguardando rota") return "warn";
  return "";
}

function documentLabel(field) {
  return field === "partialReturnProof" ? "NF parcial" : "Canhoto";
}

function documentTitle(field, invoice) {
  return `${documentLabel(field)} NF ${invoice.number}`;
}

function invoiceDocument(invoice, field) {
  return field === "partialReturnProof" ? invoice.partialReturnProof : invoice.canhoto;
}

function isImageFile(file) {
  return (file?.type || "").startsWith("image/");
}

function loadImageFromDataUrl(dataUrl) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = reject;
    image.src = dataUrl;
  });
}

function canvasToBlob(canvas, type = "image/jpeg", quality = 0.72) {
  return new Promise(resolve => canvas.toBlob(resolve, type, quality));
}

async function compressImageForAttachment(file) {
  if (!isImageFile(file) || file.size <= 220000) return file;
  try {
    const dataUrl = await readFileAsDataUrl(file);
    const image = await loadImageFromDataUrl(dataUrl);
    const maxSide = 1100;
    const scale = Math.min(1, maxSide / Math.max(image.width, image.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    const ctx = canvas.getContext("2d");
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    const blob = await canvasToBlob(canvas, "image/jpeg", 0.58);
    if (!blob || blob.size >= file.size) return file;
    const baseName = safeStorageName((file.name || "foto").replace(/\.[^.]+$/, ""));
    return new File([blob], `${baseName}.jpg`, { type: "image/jpeg", lastModified: Date.now() });
  } catch (error) {
    console.warn("Não foi possível comprimir imagem", error);
    return file;
  }
}

async function fileToStoredAttachment(file, source) {
  const preparedFile = await compressImageForAttachment(file);
  const attachedAt = new Date().toLocaleString("pt-BR");
  const base = {
    name: preparedFile.name,
    originalName: preparedFile.name === file.name ? "" : file.name,
    type: preparedFile.type || file.type || "application/octet-stream",
    size: preparedFile.size,
    originalSize: file.size,
    source,
    attachedAt
  };
  try {
    const stored = await uploadAttachmentToSupabase(preparedFile, source);
    return { ...base, ...stored };
  } catch (error) {
    console.warn("Falha ao subir arquivo no Supabase Storage", error);
    if (preparedFile.size > 900000) {
      throw new Error("Arquivo grande demais para salvar no navegador. Crie o bucket tpklog-arquivos no Supabase e tente novamente.");
    }
  }
  return {
    ...base,
    dataUrl: await readFileAsDataUrl(preparedFile),
  };
}

function safeStorageName(value) {
  return (value || "arquivo")
    .toString()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 120) || "arquivo";
}

async function uploadAttachmentToSupabase(file, source) {
  if (!SUPABASE_URL || !SUPABASE_PUBLISHABLE_KEY) throw new Error("Supabase não configurado");
  const path = `${safeStorageName(source)}/${new Date().toISOString().slice(0, 10)}/${Date.now()}-${safeStorageName(file.name)}`;
  const response = await fetch(`${SUPABASE_URL}/storage/v1/object/${SUPABASE_FILE_BUCKET}/${path}`, {
    method: "POST",
    headers: supabaseAuthHeaders({
      "Content-Type": file.type || "application/octet-stream",
      "x-upsert": "true"
    }),
    body: file
  });
  if (!response.ok) throw new Error(await response.text());
  return {
    storageBucket: SUPABASE_FILE_BUCKET,
    storagePath: path,
    url: `${SUPABASE_URL}/storage/v1/object/public/${SUPABASE_FILE_BUCKET}/${encodeURI(path)}`
  };
}

function attachmentUrl(attachment) {
  return attachment?.url || attachment?.dataUrl || "";
}

function applyAttachmentStatus(invoice, reason) {
  invoice.occurrences = invoice.occurrences || [];
  const nextStatus = invoice.canhoto && invoice.partialReturnProof
    ? "Entrega parcial"
    : (invoice.canhoto ? "Entregue" : "");

  if (!nextStatus || invoice.status === nextStatus) return;

  const previousStatus = invoice.status || "sem status";
  invoice.status = nextStatus;
  invoice.statusMode = "auto";
  invoice.occurrences.push({
    type: "Status automático",
    note: `${reason}. Status alterado de ${previousStatus} para ${nextStatus}.`,
    at: new Date().toLocaleString("pt-BR")
  });
}

function deliverySnapshot(invoice) {
  return {
    canhoto: invoice.canhoto || null,
    partialReturnProof: invoice.partialReturnProof || null,
    status: invoice.status,
    statusMode: invoice.statusMode || "",
    occurrences: [...(invoice.occurrences || [])]
  };
}

function restoreDeliverySnapshot(invoice, snapshot) {
  invoice.canhoto = snapshot.canhoto;
  invoice.partialReturnProof = snapshot.partialReturnProof;
  invoice.status = snapshot.status;
  invoice.statusMode = snapshot.statusMode;
  invoice.occurrences = snapshot.occurrences;
}

async function setInvoiceAttachment(invoice, field, file, source) {
  invoice[field] = await fileToStoredAttachment(file, source);
  const sourceText = source === "ocr" ? " pela IA" : "";
  applyAttachmentStatus(invoice, `${documentLabel(field)} anexado${sourceText}`);
}

function setView(viewId) {
  const config = roleConfig[currentSession?.role || "gerencial"] || roleConfig.gerencial;
  if (config.allowedViews && !config.allowedViews.has(viewId)) {
    viewId = config.defaultView;
  }
  if (viewId !== "picking") stopCollectorCamera();
  document.querySelectorAll(".nav-btn").forEach(btn => btn.classList.toggle("active", btn.dataset.view === viewId));
  document.querySelectorAll(".view").forEach(view => view.classList.toggle("active", view.id === viewId));
  document.querySelectorAll(".nf-only-action").forEach(action => {
    action.classList.toggle("hidden", viewId !== "nfs");
  });
  const titles = {
    dashboard: ["Painel", "Visão geral de faturamento, custos, entregas e ocorrências."],
    financeiro: ["Painel financeiro", "Faturamento geral, fornecedores, cidades, peso e pontos atendidos."],
    operacional: ["Resultado operacional", "Receita, custo por viagem, resultado por fornecedor, carro e motorista."],
    torre: ["Torre de controle", "Acompanhe cada carro em rota, localização, entregas e ocorrências."],
    nfs: ["Notas fiscais", "Acompanhe cada NF da chegada até a finalização."],
    produtos: ["Produtos", "Cadastro de produtos importado dos XMLs para preparar o picking."],
    ordens: ["Ordens de carga", "Pesquise uma ordem de carga e acompanhe entrega, devoluções e canhotos."],
    xmlTratamento: ["Tratamento de XML", "Regras por fornecedor para extrair ordem de carga, pedido, vendedor e código do cliente."],
    frete: ["Tabela de frete", "Edite regras comerciais por fornecedor e recalcule as NFs."],
    custosViagem: ["Custo de viagem", "Tabela editável para previsão de custo das rotas."],
    rotas: ["Rotas", "Veja viagens, motoristas, carros, custo e entregas vinculadas."],
    feriados: ["Feriados", "Calendário nacional e municipal usado nos alertas da roteirização."],
    ocorrencias: ["Ocorrências", "Protocolo, reentregas e cobranças de ressarcimento."],
    picking: ["Picking", "Separação de produtos por NF, unidade, caixa e coletor."],
    faturas: ["Faturas", "Pré-faturamento de fornecedores, ordens de carga e ressarcimentos."],
    integracoes: ["Integrações", "Caminho para desktop, celular, coletor, NFS-e, CT-e e rastreamento."],
    backup: ["Backup", "Cópias de segurança e manutenção do sistema."],
    motoristas: ["Motoristas", "Performance operacional por motorista."],
    veiculos: ["Veículos", "Custo e resultado por carro."],
    mobile: ["Celular motorista", "Tela inicial para o motorista registrar o que aconteceu na rua."]
  };
  document.querySelector("#pageTitle").textContent = titles[viewId][0];
  document.querySelector("#pageSubtitle").textContent = titles[viewId][1];
  document.querySelectorAll(".nf-only-action").forEach(button => button.classList.toggle("hidden", viewId !== "nfs"));
  document.querySelectorAll(".dashboard-only-action").forEach(button => button.classList.toggle("hidden", viewId !== "dashboard"));
  const filterViews = new Set(["dashboard", "financeiro", "operacional", "nfs", "ordens", "rotas", "faturas"]);
  document.querySelector(".filters")?.classList.toggle("hidden", !filterViews.has(viewId));
  document.querySelector(".demo-alert")?.classList.toggle("hidden", viewId !== "dashboard");
  document.body.dataset.currentView = viewId;
  render();
  refreshRemoteForView(viewId);
}

function configureRoleUi(session) {
  const role = session?.role || "gerencial";
  const config = roleConfig[role] || roleConfig.gerencial;
  document.body.classList.remove("role-gerencial", "role-motorista", "role-coletor");
  document.body.classList.add(`role-${role}`);
  document.querySelectorAll(".nav-btn").forEach(button => {
    const allowed = !config.allowedViews || config.allowedViews.has(button.dataset.view);
    button.classList.toggle("hidden", !allowed);
  });
  document.querySelectorAll(".topbar .actions button, .topbar .actions input").forEach(element => {
    element.classList.toggle("hidden", role !== "gerencial");
  });
  const demoAlert = document.querySelector(".demo-alert");
  if (demoAlert) {
    const hasRealInvoice = state.invoices.some(invoice => !String(invoice.id || "").startsWith("n") || !String(invoice.cargoOrder || "").includes("DEMO"));
    demoAlert.classList.toggle("hidden", role !== "gerencial" || hasRealInvoice);
  }
  if (role === "motorista" && session.driverId) {
    const select = document.querySelector("#mobileDriver");
    if (select) {
      select.value = session.driverId;
      select.disabled = true;
    }
  }
  setView(config.defaultView);
}

function fillSelect(select, values, firstLabel = "Todos") {
  select.innerHTML = `<option value="todos">${firstLabel}</option>` + values.map(value => `<option value="${esc(value.id || value)}">${esc(value.name || value)}</option>`).join("");
}

function setSelectIfAvailable(select, value, fallback = "todos") {
  if (!select) return;
  select.value = [...select.options].some(option => option.value === value) ? value : fallback;
}

function refreshDistrictFilterOptions() {
  const citySelect = document.querySelector("#cityFilter");
  const districtSelect = document.querySelector("#districtFilter");
  if (!citySelect || !districtSelect) return;
  const city = citySelect.value || "todos";
  const currentDistrict = districtSelect.value || "todos";
  const districts = state.invoices
    .filter(invoice => city === "todos" || invoice.city === city)
    .map(invoice => invoice.district || "Sem bairro")
    .filter(Boolean);
  fillSelect(districtSelect, [...new Set(districts)].sort(), "Todos");
  setSelectIfAvailable(districtSelect, currentDistrict);
}

function refreshFilters() {
  const currentSupplier = document.querySelector("#supplierFilter")?.value || "todos";
  const currentProductSupplier = document.querySelector("#productSupplierFilter")?.value || "todos";
  const currentLookupSupplier = document.querySelector("#productInvoiceSupplier")?.value || "todos";
  const currentOccurrenceSupplier = document.querySelector("#occurrenceSupplierFilter")?.value || "todos";
  const currentBillingSupplier = document.querySelector("#invoiceBillingSupplier")?.value || "todos";
  const suppliers = [...new Set([
    ...state.invoices.map(invoice => invoice.supplier),
    ...Object.values(state.products || {}).map(product => product.supplier),
    ...(state.freightRules || []).map(rule => rule.supplier)
  ].filter(value => value && value !== "PADRÃO"))].sort((a, b) => a.localeCompare(b, "pt-BR", { numeric: true }));
  const currentCity = document.querySelector("#cityFilter")?.value || "todos";
  fillSelect(document.querySelector("#supplierFilter"), suppliers);
  setSelectIfAvailable(document.querySelector("#supplierFilter"), currentSupplier);
  fillSelect(document.querySelector("#statusFilter"), statuses);
  fillSelect(document.querySelector("#driverFilter"), state.drivers);
  fillSelect(document.querySelector("#cityFilter"), [...new Set(state.invoices.map(invoice => invoice.city).filter(Boolean))].sort(), "Todas");
  setSelectIfAvailable(document.querySelector("#cityFilter"), currentCity);
  refreshDistrictFilterOptions();
  fillSelect(document.querySelector("#productSupplierFilter"), suppliers);
  fillSelect(document.querySelector("#productInvoiceSupplier"), suppliers);
  fillSelect(document.querySelector("#occurrenceSupplierFilter"), suppliers);
  fillSelect(document.querySelector("#occurrenceStatusFilter"), statuses);
  fillSelect(document.querySelector("#invoiceBillingSupplier"), suppliers);
  setSelectIfAvailable(document.querySelector("#productSupplierFilter"), currentProductSupplier);
  setSelectIfAvailable(document.querySelector("#productInvoiceSupplier"), currentLookupSupplier);
  setSelectIfAvailable(document.querySelector("#occurrenceSupplierFilter"), currentOccurrenceSupplier);
  setSelectIfAvailable(document.querySelector("#invoiceBillingSupplier"), currentBillingSupplier);
  const driverOptions = state.drivers.map(driver => ({ id: driver.id, name: driverLabel(driver) }));
  fillSelect(document.querySelector("#mobileDriver"), driverOptions, "Selecione");
  if (currentSession?.role === "motorista" && currentSession.driverId) {
    const mobileDriver = document.querySelector("#mobileDriver");
    mobileDriver.value = currentSession.driverId;
    mobileDriver.disabled = true;
  } else {
    document.querySelector("#mobileDriver").disabled = false;
  }
  fillSelect(document.querySelector("#newNfDriver"), driverOptions, "Sem motorista");
  fillSelect(document.querySelector("#routeDriverSelect"), driverOptions, "Selecione");
  fillSelect(document.querySelector("#routeVehicleSelect"), state.vehicles.map(vehicle => ({ id: vehicle.id, name: vehicleLabel(vehicle) })), "Selecione");
  fillSelect(document.querySelector("#vehicleDriverSelect"), driverOptions, "Sem motorista vinculado");
  document.querySelector("#helperOptions").innerHTML = (state.helpers || []).map(helper => `<option value="${esc(helper.name)}"></option>`).join("");
  document.querySelector("#statusTypeSelect").innerHTML = statuses.map(status => `<option value="${esc(status)}">${esc(status)}</option>`).join("");
}

function sortValue(row, key) {
  if (key === "route") return routeOf(row)?.name || "";
  if (key === "canhoto") return `${row.canhoto?.name || ""} ${row.partialReturnProof?.name || ""}`.trim();
  if (key === "basis") return freightBasisLabel(row.basis);
  if (key === "driver") return row.driver || driverOf(row.driverId)?.name || "";
  if (key === "vehicle") return row.vehicle || vehicleLabel(vehicleOf(row.vehicleId)) || row.plate || "";
  if (key === "helperName") return row.helperName || "";
  if (key === "cost") return Number.isFinite(row.cost) ? row.cost : routeCost(row);
  if (key === "nfs") return Number.isFinite(row.nfs) ? row.nfs : state.invoices.filter(invoice => invoice.routeId === row.id).length;
  if (key === "issues") return Number.isFinite(row.issues) ? row.issues : totals(state.invoices.filter(invoice => invoice.routeId === row.id)).issues;
  if (key === "field") return xmlFieldLabel(row.field);
  if (key === "mode") return xmlModeLabel(row.mode);
  if (key === "missingAction") return xmlMissingActionLabel(row.missingAction);
  if (key === "insertedAt") return dateKeyFromAny(row.insertedAt);
  return row[key];
}

function defaultSortDir(key) {
  return ["number", "supplier", "client", "city", "district", "status", "route", "routeName", "canhoto", "vehicle", "driver", "helperName", "code", "name", "unit", "cargoOrder", "region", "basis", "supplierClient", "vehicleType", "loadType", "field", "mode", "marker", "missingAction", "protocol", "type", "locationText"].includes(key) ? 1 : -1;
}

function sortedRows(table, rows) {
  const sort = tableSorts[table];
  if (!sort) return rows;
  return [...rows].sort((a, b) => {
    const av = sortValue(a, sort.key);
    const bv = sortValue(b, sort.key);
    const aNumber = typeof av === "number";
    const bNumber = typeof bv === "number";
    if (aNumber && bNumber) return (av - bv) * sort.dir;
    return (av ?? "").toString().localeCompare((bv ?? "").toString(), "pt-BR", { numeric: true }) * sort.dir;
  });
}

function setTableSort(table, key) {
  const sort = tableSorts[table] || { key, dir: defaultSortDir(key) };
  sort.dir = sort.key === key ? -sort.dir : defaultSortDir(key);
  sort.key = key;
  tableSorts[table] = sort;
  render();
}

function updateSortHeaders() {
  document.querySelectorAll(".sort-header").forEach(button => {
    if (!button.dataset.label) button.dataset.label = button.textContent.trim();
    const sort = tableSorts[button.dataset.sortTable];
    const active = sort?.key === button.dataset.sortKey;
    button.textContent = button.dataset.label;
    button.classList.toggle("active", active);
    button.title = active ? (sort.dir === 1 ? "Ordenado crescente" : "Ordenado decrescente") : "Clique para classificar";
  });
}

function renderKpis() {
  const t = totals();
  const items = [
    ["Faturamento frete", money(t.revenue), "var(--green)"],
    ["Custo por rotas", money(t.cost), "var(--red)"],
    ["Resultado", money(t.result), t.result >= 0 ? "var(--green)" : "var(--red)"],
    ["NFs", t.nfs, "var(--blue)"],
    ["Ocorrências", t.issues, "var(--amber)"]
  ];

  document.querySelector("#kpiGrid").innerHTML = items.map(([label, value, color]) => `
    <div class="kpi" style="border-left-color:${color}">
      <span>${label}</span>
      <strong>${value}</strong>
    </div>
  `).join("");
}

function renderBars() {
  const invoices = filteredInvoices();
  const byMonth = groupSum(invoices, invoice => invoice.month, invoice => invoice.freight);
  const byStatus = groupCount(invoices, invoice => invoice.status);
  document.querySelector("#billingBars").innerHTML = barRows(byMonth, money);
  document.querySelector("#statusBars").innerHTML = barRows(byStatus, value => value);
}

function groupSum(items, keyFn, valueFn) {
  return items.reduce((map, item) => {
    const key = keyFn(item) || "Sem dado";
    map[key] = (map[key] || 0) + valueFn(item);
    return map;
  }, {});
}

function groupCount(items, keyFn) {
  return items.reduce((map, item) => {
    const key = keyFn(item) || "Sem dado";
    map[key] = (map[key] || 0) + 1;
    return map;
  }, {});
}

function barRows(map, format) {
  const entries = Object.entries(map).sort((a, b) => b[1] - a[1]);
  if (!entries.length) return `<div class="empty">Sem dados no filtro atual.</div>`;
  const max = Math.max(...entries.map(([, value]) => value), 1);
  return entries.map(([label, value]) => `
    <div class="bar-row">
      <strong>${label}</strong>
      <div class="bar-track"><div class="bar-fill" style="width:${Math.max(6, (value / max) * 100)}%"></div></div>
      <span>${format(value)}</span>
    </div>
  `).join("");
}

function kpiCards(items) {
  return items.map(([label, value, color]) => `
    <div class="kpi" style="border-left-color:${color}">
      <span>${label}</span>
      <strong>${value}</strong>
    </div>
  `).join("");
}

function invoiceRegion(invoice) {
  return invoice.region || determineRegion(invoice.city);
}

function pointKey(invoice) {
  return `${invoice.clientCnpj || invoice.client}|${invoice.address || ""}|${invoice.city || ""}`;
}

function ratio(value, base) {
  return base > 0 ? value / base : 0;
}

function parseTimelineDate(value) {
  if (!value) return null;
  const raw = value.toString().trim();
  let match = raw.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  if (match) {
    return new Date(
      Number(match[1]),
      Number(match[2]) - 1,
      Number(match[3]),
      Number(match[4] || 0),
      Number(match[5] || 0),
      Number(match[6] || 0)
    );
  }

  match = raw.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{2,4})(?:,?\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  if (match) {
    const year = match[3].length === 2 ? Number(`20${match[3]}`) : Number(match[3]);
    return new Date(
      year,
      Number(match[2]) - 1,
      Number(match[1]),
      Number(match[4] || 0),
      Number(match[5] || 0),
      Number(match[6] || 0)
    );
  }

  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function formatDurationHours(hours) {
  if (!Number.isFinite(hours)) return "Sem base";
  if (hours < 24) return `${hours.toFixed(hours < 10 ? 1 : 0)} h`;
  const days = Math.floor(hours / 24);
  const rest = Math.round(hours % 24);
  return rest ? `${days}d ${rest}h` : `${days}d`;
}

function invoiceStartDate(invoice) {
  const imported = (invoice.occurrences || []).find(item => item.type === "XML importado");
  return parseTimelineDate(imported?.at)
    || parseTimelineDate(invoice.xml?.importedAt)
    || parseTimelineDate(invoice.issuedAt);
}

function invoiceDeliveryDate(invoice) {
  const occurrences = [...(invoice.occurrences || [])].reverse();
  const delivered = occurrences.find(item =>
    ["Entregue", "Entrega parcial", "Status automático"].includes(item.type)
    || /entreg/i.test(`${item.type || ""} ${item.note || ""}`)
  );
  return parseTimelineDate(delivered?.at)
    || parseTimelineDate(invoice.partialReturnProof?.attachedAt)
    || parseTimelineDate(invoice.canhoto?.attachedAt);
}

function invoiceDeliveryHours(invoice) {
  const start = invoiceStartDate(invoice);
  const end = invoiceDeliveryDate(invoice);
  if (!start || !end || end < start) return null;
  return (end - start) / 36e5;
}

function averageDeliveryHours(invoices) {
  const hours = invoices.map(invoiceDeliveryHours).filter(Number.isFinite);
  if (!hours.length) return null;
  return hours.reduce((sum, value) => sum + value, 0) / hours.length;
}

function aggregateFinance(invoices = filteredInvoices()) {
  const base = () => ({ nfs: 0, points: new Set(), weight: 0, goodsValue: 0, revenue: 0, deliveryHours: [] });
  const totals = base();
  const regions = { JF: base(), INT: base() };
  const suppliers = {};
  const cities = {};
  const clients = { JF: {}, INT: {} };

  invoices.forEach(invoice => {
    const region = invoiceRegion(invoice);
    const targets = [totals, regions[region]];
    targets.forEach(target => {
      target.nfs++;
      target.points.add(pointKey(invoice));
      target.weight += invoice.weight || 0;
      target.goodsValue += invoice.goodsValue || 0;
      target.revenue += invoice.freight || 0;
    });

    const supplierKey = `${invoice.supplier}|${region}`;
    if (!suppliers[supplierKey]) suppliers[supplierKey] = { supplier: invoice.supplier, region, nfs: 0, weight: 0, goodsValue: 0, revenue: 0, deliveryHours: [] };
    suppliers[supplierKey].nfs++;
    suppliers[supplierKey].weight += invoice.weight || 0;
    suppliers[supplierKey].goodsValue += invoice.goodsValue || 0;
    suppliers[supplierKey].revenue += invoice.freight || 0;
    const deliveryHours = invoiceDeliveryHours(invoice);
    if (Number.isFinite(deliveryHours)) suppliers[supplierKey].deliveryHours.push(deliveryHours);

    const city = invoice.city || "S/INFO";
    if (!cities[city]) cities[city] = { city, region, nfs: 0, pointsSet: new Set(), points: 0, weight: 0, goodsValue: 0, revenue: 0 };
    cities[city].nfs++;
    cities[city].pointsSet.add(pointKey(invoice));
    cities[city].weight += invoice.weight || 0;
    cities[city].goodsValue += invoice.goodsValue || 0;
    cities[city].revenue += invoice.freight || 0;

    const clientKey = pointKey(invoice);
    const bucket = clients[region];
    if (!bucket[clientKey]) bucket[clientKey] = { client: invoice.client, city: invoice.city, district: invoice.district || "", address: invoice.address || "", nfs: 0, goodsValue: 0, weight: 0 };
    bucket[clientKey].nfs++;
    bucket[clientKey].goodsValue += invoice.goodsValue || 0;
    bucket[clientKey].weight += invoice.weight || 0;
  });

  const supplierRows = Object.values(suppliers).map(row => ({
    ...row,
    goodsKg: ratio(row.goodsValue, row.weight),
    freightKg: ratio(row.revenue, row.weight),
    avgDeliveryHours: row.deliveryHours.length ? row.deliveryHours.reduce((sum, value) => sum + value, 0) / row.deliveryHours.length : null
  }));
  const cityRows = Object.values(cities).map(row => ({ ...row, points: row.pointsSet.size }));
  const clientRows = {
    JF: Object.values(clients.JF).sort((a, b) => b.goodsValue - a.goodsValue).slice(0, 10),
    INT: Object.values(clients.INT).sort((a, b) => b.goodsValue - a.goodsValue).slice(0, 10)
  };

  return { totals, regions, suppliers: supplierRows, cities: cityRows, clients: clientRows };
}

function renderFinance() {
  const data = aggregateFinance();
  const t = data.totals;
  const freightKg = ratio(t.revenue, t.weight);
  const pctLog = ratio(t.revenue, t.goodsValue) * 100;
  document.querySelector("#financeKpis").innerHTML = kpiCards([
    ["Pontos atendidos", t.points.size, "var(--blue)"],
    ["NFs", t.nfs, "var(--blue)"],
    ["Valor mercadoria", money(t.goodsValue), "var(--amber)"],
    ["Peso total", kg(t.weight), "var(--teal)"],
    ["Faturamento frete", money(t.revenue), "var(--green)"],
    ["Frete/kg médio", money(freightKg), "var(--blue)"],
    ["% logística", `${pctLog.toFixed(2)}%`, "var(--amber)"]
  ]);

  document.querySelector("#financeRegionBars").innerHTML = barRows({
    JF: data.regions.JF.revenue,
    Interior: data.regions.INT.revenue
  }, money);
  document.querySelector("#financeSupplierBars").innerHTML = barRows(
    Object.fromEntries([...data.suppliers].sort((a, b) => b.revenue - a.revenue).slice(0, 8).map(row => [`${row.supplier} ${row.region}`, row.revenue])),
    money
  );

  document.querySelector("#financeSupplierRows").innerHTML = sortedRows("financeSuppliers", data.suppliers).map(row => `
    <tr>
      <td><strong>${esc(row.supplier)}</strong></td>
      <td><span class="badge ${row.region === "JF" ? "good" : "warn"}">${esc(row.region)}</span></td>
      <td>${row.nfs}</td>
      <td>${money(row.goodsValue)}</td>
      <td>${kg(row.weight)}</td>
      <td>${money(row.goodsKg)}</td>
      <td><strong>${money(row.freightKg)}</strong></td>
      <td><strong>${money(row.revenue)}</strong></td>
      <td>${formatDurationHours(row.avgDeliveryHours)}</td>
    </tr>
  `).join("") || `<tr><td colspan="9">Sem dados no filtro atual.</td></tr>`;

  document.querySelector("#financeCityRows").innerHTML = sortedRows("financeCities", data.cities).map(row => `
    <tr>
      <td><strong>${esc(row.city)}</strong></td>
      <td><span class="badge ${row.region === "JF" ? "good" : "warn"}">${esc(row.region)}</span></td>
      <td>${row.nfs}</td>
      <td>${row.points}</td>
      <td>${kg(row.weight)}</td>
      <td>${money(row.goodsValue)}</td>
      <td><strong>${money(row.revenue)}</strong></td>
    </tr>
  `).join("") || `<tr><td colspan="7">Sem dados no filtro atual.</td></tr>`;

  renderClientRanking("#financeTopJf", data.clients.JF);
  renderClientRanking("#financeTopInt", data.clients.INT);
}

function renderClientRanking(selector, rows) {
  document.querySelector(selector).innerHTML = rows.map((client, index) => `
    <article class="client-card">
      <div><strong>${index + 1}. ${esc(client.client)}</strong><span>${money(client.goodsValue)}</span></div>
      <small>${client.nfs} NF(s) | ${kg(client.weight)} | ${esc(client.city || "")}</small>
      <small>${esc(client.address || "")} ${client.district ? `| ${esc(client.district)}` : ""}</small>
    </article>
  `).join("") || `<div class="empty">Sem clientes no filtro atual.</div>`;
}

function csvCell(value) {
  const text = (value ?? "").toString().replace(/\r?\n/g, " ").trim();
  return `"${text.replace(/"/g, "\"\"")}"`;
}

function exportDate(value) {
  const date = parseTimelineDate(value);
  return date ? date.toLocaleDateString("pt-BR") : (value || "");
}

function exportFilteredCsv() {
  const headers = [
    "fornecedor",
    "DATA",
    "ORDEM DE CARGA",
    "",
    "NF E POR CLIENTE",
    "CNPJ FORNECEDOR",
    "NF",
    "CLIENTE",
    "CNPJ CLIENTE",
    "ENDERECO",
    "N",
    "BAIRRO",
    "CIDADE",
    "OBS. NF",
    "VOLUME",
    "CODIGO CLIENTE DEC NUMERO PEDIDO ITA",
    "PESO",
    "VALOR",
    "TELEFONE",
    "VENDEDOR",
    "STATUS",
    "ROTA",
    "MOTORISTA",
    "PLACA",
    "CANHOTO",
    "NF PARCIAL"
  ];

  const exportRows = invoicesForExport();
  if (!exportRows.length) return;

  const rows = exportRows.map(invoice => {
    const route = routeOf(invoice);
    const driver = driverOf(invoice.driverId || route?.driverId);
    const vehicle = vehicleOf(invoice.vehicleId || route?.vehicleId);
    return [
      invoice.supplier,
      exportDate(invoice.issuedAt || invoice.xml?.importedAt),
      invoice.cargoOrder || "",
      "",
      invoice.orderNumber || invoice.clientCode || "",
      invoice.supplierCnpj || "",
      invoice.number,
      invoice.client,
      invoice.clientCnpj || "",
      invoice.address || "",
      "",
      invoice.district || "",
      invoice.city,
      invoice.notes || "",
      invoice.volume || "",
      invoice.clientCode || "",
      (invoice.weight || 0).toLocaleString("pt-BR", { maximumFractionDigits: 3 }),
      (invoice.goodsValue || 0).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
      invoice.clientPhone || "",
      invoice.seller || "",
      invoice.status,
      route?.name || "",
      driver?.name || "",
      vehicle?.plate || "",
      invoice.canhoto ? "Sim" : "Não",
      invoice.partialReturnProof ? "Sim" : "Não"
    ];
  });

  const csv = "\ufeff" + [headers, ...rows].map(row => row.map(csvCell).join(";")).join("\r\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  const today = new Date().toISOString().slice(0, 10);
  link.href = url;
  link.download = `TPKLOG-NFs-filtradas-${today}.csv`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 500);
  showToast(`Planilha gerada com ${rows.length} NF(s).`);
}

function routeBaseWeight(route) {
  return state.invoices
    .filter(invoice => invoice.routeId === route.id)
    .reduce((sum, invoice) => sum + (invoice.weight || 0), 0);
}

function allocatedRouteCost(route, invoice, baseWeight = routeBaseWeight(route)) {
  return baseWeight > 0 ? ((invoice.weight || 0) / baseWeight) * routeCost(route) : 0;
}

function emptyOperationalTotal() {
  return { nfs: 0, returns: 0, weight: 0, goodsValue: 0, revenue: 0, cost: 0 };
}

function addOperationalInvoice(target, invoice, cost) {
  target.nfs++;
  target.returns += issueStatuses.has(invoice.status) ? 1 : 0;
  target.weight += invoice.weight || 0;
  target.goodsValue += invoice.goodsValue || 0;
  target.revenue += invoice.freight || 0;
  target.cost += cost || 0;
}

function finalizeOperationalRow(row) {
  row.result = row.revenue - row.cost;
  row.margin = row.revenue > 0 ? (row.result / row.revenue) * 100 : 0;
  return row;
}

function buildOperationalData() {
  const visible = filteredInvoices();
  const visibleIds = new Set(visible.map(invoice => invoice.id));
  const totals = { ALL: emptyOperationalTotal(), JF: emptyOperationalTotal(), INT: emptyOperationalTotal() };
  const supplierMap = {};
  const driverMap = {};
  const returnMap = {};

  state.routes.forEach(route => {
    const routeInvoices = state.invoices.filter(invoice => invoice.routeId === route.id);
    const selectedInvoices = routeInvoices.filter(invoice => visibleIds.has(invoice.id));
    if (!selectedInvoices.length) return;

    const baseWeight = routeInvoices.reduce((sum, invoice) => sum + (invoice.weight || 0), 0);
    const routeCostUsed = routeCost(route);
    const driver = driverOf(route.driverId)?.name || "Sem motorista";
    const vehicle = vehicleOf(route.vehicleId);
    if (!driverMap[route.driverId || route.id]) {
      driverMap[route.driverId || route.id] = { id: route.driverId || route.id, driver, trips: 0, tripDetails: [], nfs: 0, returns: 0, weight: 0, goodsValue: 0, revenue: 0, cost: 0 };
    }
    driverMap[route.driverId || route.id].trips++;
    const trip = {
      id: route.id,
      name: route.name,
      date: route.date,
      driver,
      vehicle: vehicle?.plate || "Sem veículo",
      helperName: route.helperName || "Sem ajudante",
      costSource: routeCostSource(route),
      nfs: 0,
      returns: 0,
      weight: 0,
      goodsValue: 0,
      revenue: 0,
      cost: 0,
      itemsMap: {}
    };

    selectedInvoices.forEach(invoice => {
      const region = invoiceRegion(invoice);
      const cost = allocatedRouteCost(route, invoice, baseWeight);
      addOperationalInvoice(totals.ALL, invoice, cost);
      addOperationalInvoice(totals[region], invoice, cost);

      const supplierKey = `${invoice.supplier}|${region}`;
      if (!supplierMap[supplierKey]) supplierMap[supplierKey] = { supplier: invoice.supplier, region, ...emptyOperationalTotal() };
      addOperationalInvoice(supplierMap[supplierKey], invoice, cost);
      addOperationalInvoice(driverMap[route.driverId || route.id], invoice, cost);
      addOperationalInvoice(trip, invoice, cost);

      if (!trip.itemsMap[supplierKey]) trip.itemsMap[supplierKey] = { supplier: invoice.supplier, region, ...emptyOperationalTotal() };
      addOperationalInvoice(trip.itemsMap[supplierKey], invoice, cost);

      if (issueStatuses.has(invoice.status)) {
        const key = `${invoice.supplier}|${invoice.client}`;
        if (!returnMap[key]) returnMap[key] = { id: key, supplierClient: `${invoice.supplier} / ${invoice.client}`, count: 0, weight: 0, goodsValue: 0, invoices: [] };
        returnMap[key].count++;
        returnMap[key].weight += invoice.weight || 0;
        returnMap[key].goodsValue += invoice.goodsValue || 0;
        returnMap[key].invoices.push({
          id: invoice.id,
          number: invoice.number,
          status: invoice.status,
          city: invoice.city,
          routeName: route.name,
          routeDate: route.date,
          weight: invoice.weight || 0,
          goodsValue: invoice.goodsValue || 0,
          note: (invoice.occurrences || []).at(-1)?.note || ""
        });
      }
    });

    trip.cost = selectedInvoices.length === routeInvoices.length ? routeCostUsed : trip.cost;
    trip.items = Object.values(trip.itemsMap).map(finalizeOperationalRow);
    delete trip.itemsMap;
    finalizeOperationalRow(trip);
    driverMap[route.driverId || route.id].tripDetails.push(trip);
  });

  Object.values(totals).forEach(finalizeOperationalRow);
  return {
    totals,
    suppliers: Object.values(supplierMap).map(finalizeOperationalRow),
    drivers: Object.values(driverMap).map(finalizeOperationalRow),
    returns: Object.values(returnMap)
  };
}

function operationalKpis(total, label, color) {
  return kpiCards([
    [`${label} - valor transp.`, money(total.goodsValue), color],
    [`${label} - peso`, kg(total.weight), color],
    [`${label} - custo`, money(total.cost), "var(--red)"],
    [`${label} - receita`, money(total.revenue), "var(--green)"],
    [`${label} - ocorr.`, total.returns, "var(--amber)"],
    [`${label} - resultado`, money(total.result), total.result >= 0 ? "var(--green)" : "var(--red)"],
    [`${label} - margem`, `${total.margin.toFixed(1)}%`, "var(--blue)"]
  ]);
}

function operationalTripCards(trips) {
  if (!trips.length) return `<div class="empty">Sem viagens no filtro atual.</div>`;
  return `<div class="operational-detail-grid">${trips.map(trip => `
    <article class="operational-trip-card">
      <div class="card-head">
        <div>
          <strong>${esc(displayDate(trip.date))} - ${esc(trip.name)}</strong>
          <small>${esc(trip.vehicle)} | ${esc(trip.helperName)} | custo ${esc(trip.costSource)}</small>
        </div>
        <button class="btn small ghost" data-route="${esc(trip.id)}" type="button">Abrir rota</button>
      </div>
      <div class="metric-line operational-mini-metrics">
        <div class="metric"><span>NFs</span><strong>${trip.nfs}</strong></div>
        <div class="metric"><span>Ocorr.</span><strong class="${trip.returns ? "negative" : "positive"}">${trip.returns}</strong></div>
        <div class="metric"><span>Peso</span><strong>${kg(trip.weight)}</strong></div>
        <div class="metric"><span>Receita</span><strong>${money(trip.revenue)}</strong></div>
        <div class="metric"><span>Custo</span><strong>${money(trip.cost)}</strong></div>
        <div class="metric"><span>Resultado</span><strong class="${trip.result >= 0 ? "positive" : "negative"}">${money(trip.result)}</strong></div>
        <div class="metric"><span>Margem</span><strong>${trip.margin.toFixed(1)}%</strong></div>
      </div>
      <div class="rateio-list">
        <strong>Rateio por fornecedor / região</strong>
        ${(trip.items || []).map(item => `
          <div class="rateio-row">
            <span>${esc(item.supplier)} <span class="badge ${item.region === "JF" ? "good" : "warn"}">${esc(item.region)}</span></span>
            <span>${item.nfs} NF(s)</span>
            <span>${kg(item.weight)}</span>
            <span>${money(item.revenue)}</span>
            <span>${money(item.cost)}</span>
            <strong class="${item.result >= 0 ? "positive" : "negative"}">${money(item.result)} | ${item.margin.toFixed(1)}%</strong>
          </div>
        `).join("")}
      </div>
    </article>
  `).join("")}</div>`;
}

function operationalIssueDetails(row) {
  return `<div class="issue-detail-list">${(row.invoices || []).map(invoice => `
    <article class="issue-detail-card">
      <strong>NF <button class="link-btn" data-view-danfe="${esc(invoice.id)}" type="button">${esc(invoice.number)}</button> - ${esc(invoice.status)}</strong>
      <small>${esc(displayDate(invoice.routeDate))} | ${esc(invoice.routeName)} | ${esc(invoice.city)}</small>
      <small>${kg(invoice.weight)} | ${money(invoice.goodsValue)}</small>
      ${invoice.note ? `<small>${esc(invoice.note)}</small>` : ""}
    </article>
  `).join("")}</div>`;
}

function renderOperational() {
  const data = buildOperationalData();
  document.querySelector("#operationalKpisAll").innerHTML = operationalKpis(data.totals.ALL, "Geral", "var(--blue)");
  document.querySelector("#operationalKpisJf").innerHTML = operationalKpis(data.totals.JF, "JF", "var(--teal)");
  document.querySelector("#operationalKpisInt").innerHTML = operationalKpis(data.totals.INT, "Interior", "var(--amber)");

  document.querySelector("#operationalSupplierRows").innerHTML = sortedRows("operationalSuppliers", data.suppliers).map(row => `
    <tr>
      <td><strong>${esc(row.supplier)}</strong></td>
      <td><span class="badge ${row.region === "JF" ? "good" : "warn"}">${esc(row.region)}</span></td>
      <td>${row.nfs}</td>
      <td class="${row.returns ? "negative" : "positive"}">${row.returns}</td>
      <td>${kg(row.weight)}</td>
      <td>${money(row.revenue)}</td>
      <td>${money(row.cost)}</td>
      <td class="${row.result >= 0 ? "positive" : "negative"}"><strong>${money(row.result)}</strong></td>
      <td>${row.margin.toFixed(1)}%</td>
    </tr>
  `).join("") || `<tr><td colspan="9">Sem rotas com custo no filtro atual.</td></tr>`;

  document.querySelector("#operationalDriverRows").innerHTML = sortedRows("operationalDrivers", data.drivers).map(row => {
    const open = expandedOperationalDrivers.has(row.id);
    return `
      <tr class="expandable-row ${open ? "open" : ""}" data-toggle-oper-driver="${esc(row.id)}">
        <td><span class="chevron">${open ? "▾" : "▸"}</span><strong>${esc(row.driver)}</strong></td>
        <td>${row.trips}</td>
        <td>${row.nfs}</td>
        <td class="${row.returns ? "negative" : "positive"}">${row.returns}</td>
        <td>${kg(row.weight)}</td>
        <td>${money(row.revenue)}</td>
        <td>${money(row.cost)}</td>
        <td class="${row.result >= 0 ? "positive" : "negative"}"><strong>${money(row.result)}</strong></td>
      </tr>
      <tr class="details-row ${open ? "open" : ""}"><td colspan="8">${operationalTripCards(row.tripDetails || [])}</td></tr>
    `;
  }).join("") || `<tr><td colspan="8">Sem motorista com rota no filtro atual.</td></tr>`;

  document.querySelector("#operationalReturnRows").innerHTML = sortedRows("operationalReturns", data.returns).map(row => {
    const open = expandedOperationalReturns.has(row.id);
    return `
      <tr class="expandable-row ${open ? "open" : ""}" data-toggle-oper-return="${esc(row.id)}">
        <td><span class="chevron">${open ? "▾" : "▸"}</span><strong>${esc(row.supplierClient)}</strong></td>
        <td class="negative">${row.count}</td>
        <td>${kg(row.weight)}</td>
        <td>${money(row.goodsValue)}</td>
      </tr>
      <tr class="details-row ${open ? "open" : ""}"><td colspan="4">${operationalIssueDetails(row)}</td></tr>
    `;
  }).join("") || `<tr><td colspan="4">Sem ocorrências no filtro atual.</td></tr>`;
}

function renderVehiclePerformance() {
  const rows = state.vehicles.map(vehicle => {
    const invoices = filteredInvoices().filter(invoice => invoice.vehicleId === vehicle.id);
    const t = totals(invoices);
    const driver = driverOf(vehicle.driverId)?.name || "Sem motorista";
    return { vehicle: `${vehicle.plate} ${vehicle.model}`, plate: vehicle.plate, model: vehicle.model, driver, nfs: t.nfs, revenue: t.revenue, cost: t.cost, result: t.result };
  });

  document.querySelector("#vehiclePerformance").innerHTML = sortedRows("vehiclePerformance", rows).map(row => {
    return `
      <tr>
        <td><strong>${esc(row.plate)}</strong><br>${esc(row.model)}</td>
        <td>${esc(row.driver)}</td>
        <td>${row.nfs}</td>
        <td>${money(row.revenue)}</td>
        <td>${money(row.cost)}</td>
        <td class="${row.result >= 0 ? "positive" : "negative"}">${money(row.result)}</td>
      </tr>
    `;
  }).join("");
}

function renderControlTower() {
  const target = document.querySelector("#controlTowerRows");
  if (!target) return;
  const carFilter = normalizeText(document.querySelector("#towerCarFilter")?.value || "");
  const driverFilter = normalizeText(document.querySelector("#towerDriverFilter")?.value || "");
  const routeFilter = normalizeText(document.querySelector("#towerRouteFilter")?.value || "");
  const dateFilter = document.querySelector("#towerDateFilter")?.value || "";
  const rows = state.vehicles.map(vehicle => {
    const invoices = state.invoices.filter(invoice => invoice.vehicleId === vehicle.id || invoice.lastVehicleId === vehicle.id);
    const activeRoute = state.routes.find(route =>
      route.vehicleId === vehicle.id
      && state.invoices.some(invoice => invoice.routeId === route.id && invoice.status === "Em rota")
    );
    const driver = driverOf(activeRoute?.driverId || vehicle.driverId);
    const delivered = invoices.filter(invoice => invoice.status === "Entregue").length;
    const issues = invoices.filter(invoice => issueStatuses.has(invoice.status)).length;
    const active = invoices.filter(invoice => invoice.vehicleId === vehicle.id && invoice.status === "Em rota").length;
    const location = driver ? state.driverLocations?.[driver.id] : null;
    const locationText = location ? `${location.at} ${location.lat},${location.lng}` : "Sem GPS recebido";
    const locationLink = location
      ? `<a href="https://www.google.com/maps/search/?api=1&query=${location.lat},${location.lng}" target="_blank" rel="noopener">Ver mapa</a><br><span class="helper">${esc(location.at)} | ${location.accuracy || 0}m</span>`
      : `<span class="helper">Sem GPS recebido</span>`;
    return {
      date: activeRoute?.date || "",
      routeName: activeRoute?.name || "Sem rota ativa",
      vehicle: vehicleLabel(vehicle),
      plate: vehicle.plate || "Sem placa",
      model: vehicle.model || vehicle.type || "",
      driver: driverLabel(driver),
      status: active ? `${active} entrega(s) em rota` : "Sem rota ativa",
      delivered,
      issues,
      locationText,
      locationLink
    };
  }).filter(row => {
    const rowCar = normalizeText(`${row.vehicle} ${row.plate} ${row.model}`);
    const rowDriver = normalizeText(row.driver);
    const rowRoute = normalizeText(row.routeName);
    return (!carFilter || rowCar.includes(carFilter))
      && (!driverFilter || rowDriver.includes(driverFilter))
      && (!routeFilter || rowRoute.includes(routeFilter))
      && (!dateFilter || row.date === dateFilter);
  });
  target.innerHTML = sortedRows("tower", rows).map(row => `
      <tr>
        <td>${row.date ? esc(displayDate(row.date)) : "<span class='helper'>Sem data</span>"}</td>
        <td><strong>${esc(row.routeName)}</strong></td>
        <td><strong>${esc(row.plate)}</strong><br>${esc(row.model)}</td>
        <td>${esc(row.driver)}</td>
        <td>${esc(row.status)}</td>
        <td class="positive">${row.delivered}</td>
        <td class="${row.issues ? "negative" : "positive"}">${row.issues}</td>
        <td>${row.locationLink}</td>
      </tr>
    `).join("") || `<tr><td colspan="8">Nenhum veículo encontrado na Torre de Controle.</td></tr>`;
}

function renderInvoices() {
  const invoices = sortedRows("nfs", filteredInvoices());
  const visibleInvoices = invoices.slice(0, MAX_TABLE_RENDER_ROWS);
  document.querySelector("#selectAllInvoices").checked = invoices.length > 0 && invoices.every(invoice => selectedInvoiceIdsForRoute.has(invoice.id));
  document.querySelector("#createRouteFromSelected").disabled = selectedInvoiceIdsForRoute.size === 0;
  document.querySelector("#createPickingFromSelected").disabled = selectedInvoiceIdsForRoute.size === 0;
  const limitNotice = invoices.length > MAX_TABLE_RENDER_ROWS
    ? `<tr><td colspan="13" class="table-limit-warning">Mostrando ${MAX_TABLE_RENDER_ROWS.toLocaleString("pt-BR")} de ${invoices.length.toLocaleString("pt-BR")} NFs. Use filtros por data, fornecedor, cidade, bairro, NF ou ordem de carga para carregar menos linhas.</td></tr>`
    : "";
  document.querySelector("#nfRows").innerHTML = limitNotice + visibleInvoices.map(invoice => {
    const route = routeOf(invoice);
    const canhoto = invoice.canhoto;
    const partialReturnProof = invoice.partialReturnProof;
    return `
      <tr>
        <td class="invoice-select-cell"><input type="checkbox" data-select-invoice-route="${esc(invoice.id)}" ${selectedInvoiceIdsForRoute.has(invoice.id) ? "checked" : ""} aria-label="Selecionar NF ${esc(invoice.number)}"></td>
        <td><button class="link-btn" data-view-danfe="${invoice.id}" type="button">${esc(invoice.number)}</button></td>
        <td>${esc(invoice.supplier)}</td>
        <td>${esc(invoice.client)}</td>
        <td>${esc(invoice.district || "Sem bairro")}</td>
        <td>${esc(invoice.city)}${invoice.address || invoice.city ? `<br><a class="gps-link" href="${mapUrl(invoice)}" target="_blank" rel="noopener">GPS</a>` : ""}</td>
        <td>${esc(displayDate(invoiceDateKey(invoice) || invoice.insertedAt))}</td>
        <td>${kg(invoice.weight)}</td>
        <td>${money(invoice.freight)}</td>
        <td><button class="link-btn" data-select-cargo-order="${esc((invoice.cargoOrder || "").trim() || "Ordem não informada")}" type="button">${esc(invoice.cargoOrder || "Ordem não informada")}</button></td>
        <td>
          <button class="status status-btn ${statusClass(invoice.status)}" data-open-status="${invoice.id}" type="button">${esc(invoice.status)}</button>
        </td>
        <td>${route ? esc(route.name) : "Sem rota"}</td>
        <td>
          <div class="file-cell">
            ${canhoto ? `<button class="file-chip" data-view-canhoto="${invoice.id}" type="button">Ver canhoto</button>` : `<span class="helper">Sem canhoto</span>`}
            ${partialReturnProof ? `<button class="file-chip warn" data-view-partial-proof="${invoice.id}" type="button">Ver NF parcial</button>` : `<span class="helper">Sem NF parcial</span>`}
            <label class="file-action">Canhoto
              <input type="file" accept="application/pdf,image/*" data-attach-canhoto="${invoice.id}">
            </label>
            <label class="file-action">NF parcial
              <input type="file" accept="application/pdf,image/*" data-attach-partial-proof="${invoice.id}">
            </label>
          </div>
        </td>
      </tr>
    `;
  }).join("");
}

function renderRoutes() {
  const routes = sortedRows("routes", filteredRoutes());
  if (!routes.length) {
    document.querySelector("#routeCards").innerHTML = `<div class="empty">Nenhuma rota encontrada no filtro atual.</div>`;
    return;
  }

  document.querySelector("#routeCards").innerHTML = `
    <div class="table-wrap">
      <table class="compact-route-table">
        <thead>
          <tr>
            <th><button class="sort-header" data-sort-table="routes" data-sort-key="date" type="button">Data</button></th>
            <th><button class="sort-header" data-sort-table="routes" data-sort-key="name" type="button">Rota</button></th>
            <th><button class="sort-header" data-sort-table="routes" data-sort-key="driver" type="button">Motorista</button></th>
            <th><button class="sort-header" data-sort-table="routes" data-sort-key="helperName" type="button">Ajudante</button></th>
            <th><button class="sort-header" data-sort-table="routes" data-sort-key="vehicle" type="button">Veículo</button></th>
            <th><button class="sort-header" data-sort-table="routes" data-sort-key="nfs" type="button">NFs</button></th>
            <th><button class="sort-header" data-sort-table="routes" data-sort-key="cost" type="button">Custo</button></th>
            <th><button class="sort-header" data-sort-table="routes" data-sort-key="issues" type="button">Ocorr.</button></th>
            <th>Ações</th>
          </tr>
        </thead>
        <tbody>
          ${routes.map(route => {
    const invoices = state.invoices.filter(invoice => invoice.routeId === route.id);
    const t = totals(invoices);
    const driver = driverOf(route.driverId)?.name || "Sem motorista";
    const vehicle = vehicleOf(route.vehicleId);
    const cost = routeCost(route);
    const source = routeCostSource(route);
    return `
      <tr class="clickable-row ${selectedRouteId === route.id ? "selected-row" : ""}" data-route="${esc(route.id)}">
        <td>${displayDate(route.date)}</td>
        <td><strong>${esc(route.name)}</strong></td>
        <td><strong class="driver-highlight">${esc(driver)}</strong></td>
        <td>${esc(route.helperName || "Sem ajudante")}</td>
        <td>${esc(vehicleLabel(vehicle))}</td>
        <td>${t.nfs}</td>
        <td>${money(cost)} <span class="helper">${source}</span></td>
        <td class="${t.issues ? "negative" : "positive"}">${t.issues}</td>
        <td class="row-actions">
          <button class="btn small ghost" data-route="${esc(route.id)}" type="button">Abrir</button>
          <button class="btn small ghost danger" data-delete-route="${esc(route.id)}" type="button">Apagar</button>
        </td>
      </tr>
    `;
  }).join("")}
        </tbody>
      </table>
    </div>
  `;
}

function openRouteModal(routeId) {
  selectedRouteId = routeId;
  renderRouteDetail();
  document.querySelector("#routeModal").showModal();
}

function filteredRoutes() {
  const search = normalizeText(document.querySelector("#routeSearchFilter")?.value || "");
  const start = document.querySelector("#routeStartFilter")?.value || "";
  const end = document.querySelector("#routeEndFilter")?.value || "";
  return [...state.routes].filter(route => {
    const invoices = state.invoices.filter(invoice => invoice.routeId === route.id);
    const driver = driverOf(route.driverId)?.name || "";
    const vehicle = vehicleOf(route.vehicleId);
    const haystack = normalizeText([
      route.name,
      route.date,
      route.helperName,
      driver,
      vehicle?.plate,
      vehicle?.name,
      vehicle?.model,
      invoices.map(invoice => invoice.number).join(" ")
    ].filter(Boolean).join(" "));
    return (!start || (route.date || "") >= start)
      && (!end || (route.date || "") <= end)
      && (!search || haystack.includes(search));
  });
}

async function copySellerRouteSummary() {
  const routeIds = new Set(filteredRoutes().map(route => route.id));
  const invoices = state.invoices.filter(invoice => routeIds.has(invoice.routeId));
  if (!invoices.length) {
    showToast("Não há NFs nas rotas filtradas para copiar.", "warn");
    return;
  }
  const bySupplier = {};
  invoices.forEach(invoice => {
    const supplier = invoice.supplier || "Fornecedor não informado";
    const city = invoice.city || "Cidade não informada";
    bySupplier[supplier] = bySupplier[supplier] || {};
    bySupplier[supplier][city] = bySupplier[supplier][city] || [];
    bySupplier[supplier][city].push(invoice);
  });
  const parts = [];
  Object.entries(bySupplier).sort(([a], [b]) => a.localeCompare(b, "pt-BR")).forEach(([supplier, cities]) => {
    const total = Object.values(cities).flat().length;
    parts.push(`Fornecedor: ${supplier} | Data: ${new Date().toLocaleDateString("pt-BR")}`);
    Object.entries(cities).sort(([a], [b]) => a.localeCompare(b, "pt-BR")).forEach(([city, list]) => {
      parts.push(`\n📍 ${city}: ${list.length.toString().padStart(2, "0")} Nota(s)`);
      list.sort((a, b) => String(a.client).localeCompare(String(b.client), "pt-BR", { numeric: true }))
        .forEach(invoice => parts.push(`${invoice.client} – ${invoice.number}`));
    });
    parts.push(`\n✅ TOTAL GERAL: ${total} NOTAS FISCAIS\n`);
  });
  const text = parts.join("\n");
  try {
    await navigator.clipboard.writeText(text);
    showToast("Resumo copiado. Agora é só colar no WhatsApp dos vendedores.");
  } catch {
    prompt("Copie o resumo para enviar no WhatsApp:", text);
  }
}

function routeDriverOptions(selectedId) {
  return state.drivers.map(driver => `<option value="${esc(driver.id)}" ${driver.id === selectedId ? "selected" : ""}>${esc(driver.name)}</option>`).join("");
}

function routeVehicleOptions(selectedId) {
  return state.vehicles.map(vehicle => `<option value="${esc(vehicle.id)}" ${vehicle.id === selectedId ? "selected" : ""}>${esc(vehicle.plate)} - ${esc(vehicle.model)}</option>`).join("");
}

function mapUrl(invoice) {
  const address = [invoice.address, invoice.district, invoice.city, invoice.uf].filter(Boolean).join(", ");
  const destination = address || invoice.city || "";
  return `https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(TPKLOG_ORIGIN_ADDRESS)}&destination=${encodeURIComponent(destination)}&travelmode=driving`;
}

function renderRouteDetail() {
  const route = byId(state.routes, selectedRouteId);
  const detail = document.querySelector("#routeDetail");
  if (!route) {
    detail.innerHTML = `<div class="empty">Selecione uma rota para ver as entregas.</div>`;
    return;
  }

  document.querySelector("#routeDetailHint").textContent = `${route.name} | ${displayDate(route.date)}`;
  const invoices = state.invoices.filter(invoice => invoice.routeId === route.id);
  const t = totals(invoices);
  const cost = routeCost(route);
  const costSource = routeCostSource(route);
  detail.innerHTML = `
    <form class="route-edit" data-route-edit="${esc(route.id)}">
      <label>Nome <input name="name" value="${esc(route.name)}"></label>
      <label>Data <input name="date" type="date" value="${esc(route.date || "")}"></label>
      <label>Veículo <select name="vehicleId">${routeVehicleOptions(route.vehicleId)}</select></label>
      <label>Motorista <select name="driverId">${routeDriverOptions(route.driverId)}</select></label>
      <label>Ajudante <input name="helperName" list="helperOptions" value="${esc(route.helperName || "")}" placeholder="Nome do ajudante"></label>
      <label>Tipo de carga
        <select name="loadType">
          <option value="seco" ${route.loadType === "seco" ? "selected" : ""}>Seco / térmico</option>
          <option value="refrigerado" ${route.loadType === "refrigerado" ? "selected" : ""}>Refrigerado / congelado</option>
        </select>
      </label>
      <label>KM previsto <input name="estimatedKm" type="number" min="0" step="0.1" value="${route.estimatedKm || 0}"></label>
      <label>Pedágio <input name="toll" type="number" min="0" step="0.01" value="${route.toll || 0}"></label>
      <label>Alimentação <input name="meal" type="number" min="0" step="0.01" value="${route.meal || 0}"></label>
      <label class="check-label"><input name="overnight" type="checkbox" ${route.overnight ? "checked" : ""}> Teve pernoite</label>
      <label>Custo previsto <input name="predictedCost" type="number" min="0" step="0.01" value="${route.predictedCost || 0}"></label>
      <label>Custo real final <input name="actualCost" type="number" min="0" step="0.01" value="${route.actualCost || ""}" placeholder="Preencha ao fechar a viagem"></label>
      <label class="wide-field">Observação para o motorista <input name="observation" value="${esc(route.observation || "")}" placeholder="Orientações para aparecer no relatório"></label>
      <label class="route-nf-input">Adicionar NFs à rota
        <textarea name="addInvoiceNumbers" rows="4" placeholder="Cole uma NF por linha para incluir nesta rota"></textarea>
      </label>
      <div class="route-edit-actions">
        <button class="btn small" type="submit">Salvar rota</button>
        <button class="btn small ghost" data-print-route="${esc(route.id)}" type="button">Relatório conferência</button>
      </div>
    </form>
    <div class="metric-line route-summary">
      <div class="metric"><span>NFs</span><strong>${t.nfs}</strong></div>
      <div class="metric"><span>Peso</span><strong>${kg(t.weight)}</strong></div>
      <div class="metric"><span>Receita</span><strong>${money(t.revenue)}</strong></div>
      <div class="metric"><span>Custo ${costSource}</span><strong>${money(cost)}</strong></div>
      <div class="metric"><span>Dif. real x previsto</span><strong class="${(route.actualCost || 0) && route.actualCost - route.predictedCost > 0 ? "negative" : "positive"}">${route.actualCost ? money((route.actualCost || 0) - (route.predictedCost || 0)) : "Aguardando real"}</strong></div>
      <div class="metric"><span>Resultado</span><strong class="${t.revenue - cost >= 0 ? "positive" : "negative"}">${money(t.revenue - cost)}</strong></div>
    </div>
    <div class="stop-list">
      ${invoices.map(invoice => `
        <div class="stop">
          <strong>NF <button class="link-btn" data-view-danfe="${invoice.id}" type="button">${esc(invoice.number)}</button> - ${esc(invoice.client)}</strong>
          <small>${esc(invoice.address || "")} ${invoice.address ? "|" : ""} ${esc(invoice.district || "Sem bairro")} | ${esc(invoice.city)} | ${kg(invoice.weight)}</small>
          <small>Inserida em ${esc(displayDate(invoiceDateKey(invoice) || invoice.insertedAt))}</small>
          <small>${invoice.address || invoice.city ? `<a class="btn small ghost gps-btn" href="${mapUrl(invoice)}" target="_blank" rel="noopener">Abrir no GPS</a>` : ""}</small>
          <button class="btn small ghost" data-remove-route-invoice="${esc(invoice.id)}" type="button">Tirar da rota</button>
        </div>
      `).join("") || `<div class="empty">Rota sem entregas.</div>`}
    </div>
  `;
}

function routeTokens(value) {
  return [...new Set((value || "").split(/[\s,;]+/).map(token => token.trim()).filter(Boolean))];
}

function routeCandidates(token) {
  const digits = token.replace(/\D/g, "");
  if (digits.length >= 30) {
    return state.invoices.filter(invoice => {
      const access = (invoice.accessKey || "").replace(/\D/g, "");
      return access && (access === digits || access.includes(digits) || digits.includes(access));
    });
  }
  const normalized = normalizeInvoiceNumber(token);
  return state.invoices.filter(invoice => normalizeInvoiceNumber(invoice.number) === normalized);
}

function vehicleCapacityKg(vehicle) {
  if (!vehicle) return 0;
  const raw = [vehicle.capacity, vehicle.type, vehicle.model].filter(Boolean).join(" ");
  const normalized = raw.replace(/\./g, "").replace(",", ".").toUpperCase();
  const kgMatch = normalized.match(/(\d+(?:\.\d+)?)\s*(?:KG|KGS)/);
  if (kgMatch) return Number(kgMatch[1]) || 0;
  const numberMatch = normalized.match(/\b(\d{3,5}(?:\.\d+)?)\b/);
  return numberMatch ? Number(numberMatch[1]) || 0 : 0;
}

function routePreviewFromForm(form) {
  const tokens = routeTokens(new FormData(form).get("invoiceNumbers"));
  const invoices = [];
  const selected = new Set();
  const missing = [];
  const ambiguous = [];
  const blocked = [];

  tokens.forEach(token => {
    const candidates = routeCandidates(token);
    if (!candidates.length) {
      missing.push(token);
      return;
    }
    if (candidates.length > 1) ambiguous.push(token);
    const invoice = candidates[0];
    if (finalRouteStatuses.has(invoice.status)) {
      blocked.push(invoice);
      return;
    }
    if (!selected.has(invoice.id)) {
      invoices.push(invoice);
      selected.add(invoice.id);
    }
  });

  return { tokens, invoices, missing, ambiguous, blocked };
}

function renderRouteDraftSummary(form) {
  const box = document.querySelector("#routeDraftSummary");
  if (!box) return;
  const { tokens, invoices, missing, ambiguous, blocked } = routePreviewFromForm(form);
  if (!tokens.length) {
    box.classList.add("hidden");
    box.innerHTML = "";
    return;
  }

  const vehicle = vehicleOf(form.elements.vehicle?.value);
  const capacity = vehicleCapacityKg(vehicle);
  const totalWeight = invoices.reduce((sum, invoice) => sum + invoice.weight, 0);
  const totalValue = invoices.reduce((sum, invoice) => sum + invoice.goodsValue, 0);
  const totalFreight = invoices.reduce((sum, invoice) => sum + invoice.freight, 0);
  const weightPct = capacity ? (totalWeight / capacity) * 100 : 0;
  const weightClass = capacity && totalWeight > capacity ? "negative" : "positive";
  const supplierRows = Object.values(invoices.reduce((map, invoice) => {
    const key = invoice.supplier || "S/INFO";
    if (!map[key]) map[key] = { supplier: key, nfs: 0, weight: 0, value: 0 };
    map[key].nfs++;
    map[key].weight += invoice.weight;
    map[key].value += invoice.goodsValue;
    return map;
  }, {}));

  box.classList.remove("hidden");
  box.innerHTML = `
    <div class="route-draft-head">
      <strong>Resumo da carga antes de gerar rota</strong>
      ${capacity ? `<span>Capacidade do carro: <b>${kg(capacity)}</b></span>` : `<span class="helper">Selecione o veículo para comparar com a capacidade.</span>`}
    </div>
    <div class="kpi-grid compact">
      <div class="kpi"><span>NFs encontradas</span><strong>${invoices.length}</strong></div>
      <div class="kpi"><span>Peso no carro</span><strong class="${weightClass}">${kg(totalWeight)}</strong></div>
      <div class="kpi"><span>Uso da capacidade</span><strong class="${weightClass}">${capacity ? `${weightPct.toFixed(1)}%` : "Sem veículo"}</strong></div>
      <div class="kpi"><span>Valor mercadoria</span><strong>${money(totalValue)}</strong></div>
      <div class="kpi"><span>Frete previsto</span><strong>${money(totalFreight)}</strong></div>
    </div>
    ${missing.length ? `<div class="toast warn">Não encontrei: ${missing.map(esc).join(", ")}</div>` : ""}
    ${ambiguous.length ? `<div class="toast warn">Há NFs repetidas. Ao gerar a rota eu vou pedir para escolher o fornecedor: ${ambiguous.map(esc).join(", ")}.</div>` : ""}
    ${blocked.length ? `<div class="toast warn">Estas NFs estão entregues/devolvidas e não entram automaticamente: ${blocked.map(invoice => `NF ${esc(invoice.number)} - ${esc(invoice.supplier)} (${esc(invoice.status)})`).join(", ")}.</div>` : ""}
    <div class="table-wrap compact-table">
      <table>
        <thead><tr><th>NF</th><th>Fornecedor</th><th>Cliente</th><th>Cidade / bairro</th><th>Peso</th><th>Valor</th></tr></thead>
        <tbody>${invoices.map(invoice => `
          <tr>
            <td><button class="link-btn" data-view-danfe="${esc(invoice.id)}" type="button">${esc(invoice.number)}</button></td>
            <td>${esc(invoice.supplier)}</td>
            <td>${esc(invoice.client)}</td>
            <td>${esc(invoice.city)} / ${esc(invoice.district || "Sem bairro")}</td>
            <td>${kg(invoice.weight)}</td>
            <td>${money(invoice.goodsValue)}</td>
          </tr>
        `).join("") || `<tr><td colspan="6">Nenhuma NF válida ainda.</td></tr>`}</tbody>
      </table>
    </div>
    ${supplierRows.length > 1 ? `<div class="route-draft-suppliers">${supplierRows.map(row => `<span><b>${esc(row.supplier)}</b>: ${row.nfs} NF(s), ${kg(row.weight)}, ${money(row.value)}</span>`).join("")}</div>` : ""}
  `;
}

function routeDraftFromForm(form) {
  const data = Object.fromEntries(new FormData(form));
  const vehicle = vehicleOf(data.vehicle);
  const vehicleType = vehicle?.type || vehicleTypeFromModel(vehicle?.model || "");
  const values = {
    vehicleId: data.vehicle,
    vehicleType,
    loadType: data.loadType || "seco",
    estimatedKm: Number(data.estimatedKm) || 0,
    toll: Number(data.toll) || 0,
    meal: Number(data.meal) || 0,
    overnight: Boolean(data.overnight)
  };
  const predictedCost = Number(data.predictedCost) || calculatePredictedRouteCost(values);
  return {
    name: (data.name || "").trim(),
    date: data.date || new Date().toISOString().slice(0, 10),
    driverId: data.driver,
    vehicleId: data.vehicle,
    helperName: (data.helperName || "").trim(),
    observation: (data.observation || "").trim(),
    vehicleType,
    loadType: values.loadType,
    estimatedKm: values.estimatedKm,
    toll: values.toll,
    meal: values.meal,
    overnight: values.overnight,
    predictedCost,
    actualCost: 0,
    tokens: routeTokens(data.invoiceNumbers)
  };
}

function routeFormCostValues(form) {
  const data = Object.fromEntries(new FormData(form));
  const vehicleId = data.vehicle || data.vehicleId;
  const vehicle = vehicleOf(vehicleId);
  return {
    vehicleId,
    vehicleType: vehicle?.type || vehicleTypeFromModel(vehicle?.model || ""),
    loadType: data.loadType || "seco",
    estimatedKm: Number(data.estimatedKm) || 0,
    toll: Number(data.toll) || 0,
    meal: Number(data.meal) || 0,
    overnight: Boolean(data.overnight)
  };
}

function updateRouteCostPreview(form, force = false) {
  const field = form.querySelector("[name='predictedCost']");
  if (!field) return;
  if (!force && field.dataset.manual === "true") return;
  field.value = calculatePredictedRouteCost(routeFormCostValues(form)).toFixed(2);
}

function resolveRouteDraft(draft, selectedByToken = {}) {
  const invoices = [];
  const missing = [];
  const conflicts = [];
  const blocked = [];
  const selectedIds = new Set();

  draft.tokens.forEach(token => {
    const candidates = routeCandidates(token);
    if (!candidates.length) {
      missing.push(token);
      return;
    }
    if (candidates.length > 1 && !selectedByToken[token]) {
      conflicts.push({ token, candidates });
      return;
    }
    const chosen = selectedByToken[token] ? byId(state.invoices, selectedByToken[token]) : candidates[0];
    if (chosen && finalRouteStatuses.has(chosen.status)) {
      blocked.push({ token, invoice: chosen, status: chosen.status });
      return;
    }
    if (chosen && !selectedIds.has(chosen.id)) {
      invoices.push(chosen);
      selectedIds.add(chosen.id);
    }
  });

  return { invoices, missing, conflicts, blocked };
}

function renderRouteConflicts(conflicts, missing = [], blocked = []) {
  const box = document.querySelector("#routeConflictBox");
  box.classList.remove("hidden");
  box.innerHTML = `
    ${missing.length ? `<div class="toast warn">Não encontrei estas NFs: ${missing.map(esc).join(", ")}</div>` : ""}
    ${blocked.length ? `<div class="toast warn">Não roteirizei estas NFs porque já estão entregues/devolvidas: ${blocked.map(item => `NF ${esc(item.invoice.number)} (${esc(item.status)})`).join(", ")}.</div>` : ""}
    <strong>Escolha o fornecedor das NFs repetidas para continuar:</strong>
    ${conflicts.map(conflict => `
      <label>${esc(conflict.token)}
        <select data-route-conflict="${esc(conflict.token)}">
          ${conflict.candidates.map(invoice => `<option value="${esc(invoice.id)}">NF ${esc(invoice.number)} - ${esc(invoice.supplier)} - ${esc(invoice.client)}</option>`).join("")}
        </select>
      </label>
    `).join("")}
    <button class="btn small" id="resolveRouteConflicts" type="button">Continuar geração da rota</button>
  `;
}

function clearRouteConflicts() {
  const box = document.querySelector("#routeConflictBox");
  box.classList.add("hidden");
  box.innerHTML = "";
  pendingRouteDraft = null;
  pendingClientPrompt = null;
}

function clientRouteKey(invoice) {
  const cnpj = onlyDigits(invoice.clientCnpj || "");
  if (cnpj) return `cnpj:${cnpj}`;
  return normalizeText([invoice.client, invoice.address, invoice.district, invoice.city].filter(Boolean).join("|"));
}

function sameClientPendingInvoices(invoices) {
  const selected = new Set(invoices.map(invoice => invoice.id));
  const keys = new Set(invoices.map(clientRouteKey).filter(Boolean));
  return state.invoices.filter(invoice =>
    !selected.has(invoice.id)
    && !invoice.routeId
    && !finalRouteStatuses.has(invoice.status)
    && keys.has(clientRouteKey(invoice))
  );
}

function renderSameClientPrompt(draft, invoices, missing = [], blocked = [], pending = []) {
  const box = document.querySelector("#routeConflictBox");
  box.classList.remove("hidden");
  pendingClientPrompt = { draft, invoices, missing, blocked, pending };
  box.innerHTML = `
    <strong>Há outras NFs paradas para os mesmos clientes.</strong>
    <span class="helper">Marque as que deseja incluir nesta rota, ou siga ciente para continuar sem elas.</span>
    ${pending.map(invoice => `
      <label class="check-label">
        <input type="checkbox" data-pending-client-invoice="${esc(invoice.id)}">
        NF <button class="link-btn" data-view-danfe="${esc(invoice.id)}" type="button">${esc(invoice.number)}</button>
        - ${esc(displayDate(invoiceDateKey(invoice) || invoice.insertedAt))}
        - ${esc(invoice.supplier)} - ${esc(invoice.client)}
        - ${esc(invoice.city)} / ${esc(invoice.district || "sem bairro")}
        - ${kg(invoice.weight)} - ${money(invoice.goodsValue)}
      </label>
    `).join("")}
    <div class="row-actions">
      <button class="btn small" id="includePendingClientInvoices" type="button">Incluir marcadas</button>
      <button class="btn small ghost" id="continueWithoutPendingClientInvoices" type="button">Estou ciente e continuar</button>
    </div>
  `;
}

function continuePendingClientPrompt(includeMarked) {
  if (!pendingClientPrompt) return;
  const { draft, missing, blocked, pending } = pendingClientPrompt;
  let invoices = [...pendingClientPrompt.invoices];
  if (includeMarked) {
    document.querySelectorAll("[data-pending-client-invoice]:checked").forEach(input => {
      const invoice = byId(state.invoices, input.dataset.pendingClientInvoice);
      if (invoice && !invoices.some(item => item.id === invoice.id)) invoices.push(invoice);
    });
  }
  clearRouteConflicts();
  const created = createRouteFromDraft(draft, invoices, missing, blocked);
  if (created) document.querySelector("#routeBuilderForm")?.reset();
}

function holidayWarningsForRoute(date, invoices) {
  const routeDate = dateKeyFromAny(date);
  if (!routeDate) return [];
  const routeTime = new Date(`${routeDate}T00:00:00`).getTime();
  const cities = new Set(invoices.map(invoice => normalizeText(invoice.city)).filter(Boolean));
  return (state.holidays || []).filter(holiday => {
    const holidayCity = normalizeText(holiday.city || "NACIONAL");
    const appliesCity = holidayCity === "NACIONAL" || holidayCity === "TODOS" || cities.has(holidayCity);
    if (!appliesCity) return false;
    const holidayTime = new Date(`${holiday.date}T00:00:00`).getTime();
    return Math.abs((routeTime - holidayTime) / 86400000) <= 1;
  });
}

function alertHolidayWarnings(date, invoices) {
  const warnings = holidayWarningsForRoute(date, invoices);
  if (!warnings.length) return;
  const lines = warnings.slice(0, 12).map(holiday => `${displayDate(holiday.date)} - ${holiday.city}: ${holiday.name} (${holiday.type})`);
  alert(`Atenção: há feriado ou ponto facultativo próximo da saída da rota.\n\n${lines.join("\n")}`);
}

function createRouteFromDraft(draft, invoices, missing = [], blocked = []) {
  if (!invoices.length) {
    const blockedText = blocked.length ? ` ${blocked.length} NF(s) bloqueada(s) por status final.` : "";
    showToast(`Nenhuma NF encontrada para gerar a rota.${blockedText}`, "warn");
    return false;
  }
  const driver = driverOf(draft.driverId);
  const vehicle = vehicleOf(draft.vehicleId);
  alertHolidayWarnings(draft.date, invoices);
  const route = {
    id: `r${Date.now()}`,
    date: draft.date,
    name: draft.name || `${displayDate(draft.date)} - ${driver?.name || "Rota"}`,
    driverId: draft.driverId,
    vehicleId: draft.vehicleId,
    helperName: draft.helperName || "",
    observation: draft.observation || "",
    vehicleType: draft.vehicleType,
    loadType: draft.loadType,
    estimatedKm: draft.estimatedKm,
    toll: draft.toll,
    meal: draft.meal,
    overnight: draft.overnight,
    predictedCost: draft.predictedCost,
    actualCost: draft.actualCost || 0
  };
  state.routes.push(route);
  invoices.forEach(invoice => {
    invoice.routeId = route.id;
    invoice.driverId = route.driverId;
    invoice.vehicleId = route.vehicleId;
    if (!finalRouteStatuses.has(invoice.status)) invoice.status = "Em rota";
    invoice.occurrences = invoice.occurrences || [];
    invoice.occurrences.push({
      type: "Roteirizada",
      note: `${route.name} | ${driver?.name || "sem motorista"} | ${vehicle?.plate || "sem placa"}`,
      at: new Date().toLocaleString("pt-BR")
    });
  });
  selectedRouteId = route.id;
  invoices.forEach(invoice => selectedInvoiceIdsForRoute.delete(invoice.id));
  saveState();
  refreshFilters();
  render();
  const skipped = missing.length ? ` ${missing.length} NF(s) não encontrada(s).` : "";
  const blockedText = blocked.length ? ` ${blocked.length} NF(s) bloqueada(s) por já estar entregue/devolvida.` : "";
  showToast(`Rota gerada com ${invoices.length} NF(s).${skipped}${blockedText}`, missing.length || blocked.length ? "warn" : "success");
  return true;
}

function handleRouteBuilder(form) {
  const draft = routeDraftFromForm(form);
  const result = resolveRouteDraft(draft);
  if (result.conflicts.length) {
    pendingRouteDraft = draft;
    renderRouteConflicts(result.conflicts, result.missing, result.blocked);
    return false;
  }
  const pendingSameClient = sameClientPendingInvoices(result.invoices);
  if (pendingSameClient.length) {
    renderSameClientPrompt(draft, result.invoices, result.missing, result.blocked, pendingSameClient);
    return false;
  }
  clearRouteConflicts();
  return createRouteFromDraft(draft, result.invoices, result.missing, result.blocked);
}

function resolvePendingRouteConflicts() {
  if (!pendingRouteDraft) return;
  const selected = {};
  document.querySelectorAll("[data-route-conflict]").forEach(select => {
    selected[select.dataset.routeConflict] = select.value;
  });
  const result = resolveRouteDraft(pendingRouteDraft, selected);
  if (result.conflicts.length) {
    renderRouteConflicts(result.conflicts, result.missing, result.blocked);
    return;
  }
  const draft = pendingRouteDraft;
  const pendingSameClient = sameClientPendingInvoices(result.invoices);
  if (pendingSameClient.length) {
    renderSameClientPrompt(draft, result.invoices, result.missing, result.blocked, pendingSameClient);
    return;
  }
  clearRouteConflicts();
  const created = createRouteFromDraft(draft, result.invoices, result.missing, result.blocked);
  if (created) document.querySelector("#routeBuilderForm")?.reset();
}

function saveRouteEdit(form) {
  const route = byId(state.routes, form.dataset.routeEdit);
  if (!route) return;
  const data = Object.fromEntries(new FormData(form));
  const vehicle = vehicleOf(data.vehicleId);
  route.name = (data.name || route.name).trim();
  route.date = data.date || route.date;
  route.driverId = data.driverId;
  route.vehicleId = data.vehicleId;
  route.helperName = (data.helperName || "").trim();
  route.observation = (data.observation || "").trim();
  route.vehicleType = vehicle?.type || vehicleTypeFromModel(vehicle?.model || "");
  route.loadType = data.loadType || "seco";
  route.estimatedKm = Number(data.estimatedKm) || 0;
  route.toll = Number(data.toll) || 0;
  route.meal = Number(data.meal) || 0;
  route.overnight = Boolean(data.overnight);
  route.predictedCost = Number(data.predictedCost) || calculatePredictedRouteCost(route);
  route.actualCost = Number(data.actualCost) || 0;
  route.cost = routeCost(route);
  state.invoices.filter(invoice => invoice.routeId === route.id).forEach(invoice => {
    invoice.driverId = route.driverId;
    invoice.vehicleId = route.vehicleId;
  });
  const addTokens = routeTokens(data.addInvoiceNumbers);
  if (addTokens.length) {
    const result = resolveRouteDraft({ tokens: addTokens });
    if (result.conflicts.length) {
      alert("Há NF repetida em mais de um fornecedor. Para incluir, use a montagem de carga e escolha o fornecedor.");
    }
    result.invoices.forEach(invoice => {
      invoice.routeId = route.id;
      invoice.driverId = route.driverId;
      invoice.vehicleId = route.vehicleId;
      if (!finalRouteStatuses.has(invoice.status)) invoice.status = "Em rota";
      invoice.occurrences = invoice.occurrences || [];
      invoice.occurrences.push({
        type: "Incluída na rota",
        note: `${route.name} | ${vehicle?.plate || "sem placa"}`,
        at: new Date().toLocaleString("pt-BR")
      });
    });
    if (result.invoices.length) alertHolidayWarnings(route.date, result.invoices);
    if (result.blocked.length) {
      alert(`Não incluí ${result.blocked.length} NF(s), pois já estão entregues/devolvidas.`);
    }
    if (result.missing.length) {
      alert(`Não encontrei estas NFs: ${result.missing.join(", ")}`);
    }
  }
  saveState();
  render();
  renderRouteDetail();
  showToast("Rota atualizada. O resultado operacional foi recalculado.");
}

function removeInvoiceFromRoute(id) {
  const invoice = byId(state.invoices, id);
  if (!invoice || !invoice.routeId) return;
  const route = routeOf(invoice);
  invoice.routeId = "";
  invoice.driverId = "";
  invoice.vehicleId = "";
  if (invoice.status === "Em rota") invoice.status = "Aguardando rota";
  invoice.occurrences = invoice.occurrences || [];
  invoice.occurrences.push({
    type: "Retirada da rota",
    note: `Retirada manualmente da rota ${route?.name || "sem rota"}.`,
    at: new Date().toLocaleString("pt-BR")
  });
  saveState();
  render();
  if (document.querySelector("#routeModal")?.open) renderRouteDetail();
  showToast(`NF ${invoice.number} retirada da rota e liberada para nova roteirização.`);
}

function deleteRoute(routeId) {
  const route = byId(state.routes, routeId);
  if (!route) return;
  if (!confirm(`Apagar a rota ${route.name}? As NFs voltarão para Sem rota.`)) return;
  state.invoices.forEach(invoice => {
    if (invoice.routeId === routeId) {
      invoice.lastRouteId = routeId;
      invoice.lastDriverId = invoice.driverId;
      invoice.routeId = "";
      invoice.routeName = "";
      invoice.driverId = "";
      invoice.vehicleId = "";
      if (invoice.status === "Em rota") invoice.status = "Recebida";
      invoice.occurrences = invoice.occurrences || [];
      invoice.occurrences.push({
        type: "Rota apagada",
        note: `Saiu da rota ${route.name}.`,
        at: new Date().toLocaleString("pt-BR")
      });
    }
  });
  state.routes = state.routes.filter(item => item.id !== routeId);
  if (selectedRouteId === routeId) selectedRouteId = state.routes[0]?.id || "";
  saveState();
  refreshFilters();
  render();
  showToast("Rota apagada e NFs liberadas para roteirização.", "success");
}

function printRouteReport(routeId) {
  const route = byId(state.routes, routeId);
  if (!route) return;
  const sortChoice = (window.prompt("Ordenar relatório por CLIENTE ou FORNECEDOR?", "CLIENTE") || "CLIENTE").toUpperCase();
  const sortBySupplier = sortChoice.startsWith("F");
  const driver = driverOf(route.driverId)?.name || "Sem motorista";
  const vehicle = vehicleOf(route.vehicleId)?.plate || "Sem placa";
  const routeDate = displayDate(route.date);
  const invoices = state.invoices.filter(invoice => invoice.routeId === route.id)
    .sort((a, b) => {
      const cityCompare = (a.city || "").localeCompare(b.city || "", "pt-BR");
      if (cityCompare) return cityCompare;
      if (sortBySupplier) {
        return (a.supplier || "").localeCompare(b.supplier || "", "pt-BR")
          || (a.client || "").localeCompare(b.client || "", "pt-BR")
          || (a.number || "").localeCompare(b.number || "", "pt-BR", { numeric: true });
      }
      return (a.client || "").localeCompare(b.client || "", "pt-BR")
        || (a.supplier || "").localeCompare(b.supplier || "", "pt-BR")
        || (a.number || "").localeCompare(b.number || "", "pt-BR", { numeric: true });
    });
  let lastCity = "";
  const invoiceRows = invoices.map(invoice => {
    const city = invoice.city || "";
    const cityBreak = lastCity && city !== lastCity
      ? `<tr class="city-break"><td colspan="10"></td></tr>`
      : "";
    lastCity = city;
    const issuedAt = displayDate(invoiceDateKey(invoice) || invoice.issuedAt || invoice.xml?.issuedAt || invoice.insertedAt || invoice.xml?.importedAt || "");
    return `${cityBreak}<tr><td><span class="check"></span></td><td></td><td>${esc(issuedAt)}</td><td>${esc(invoice.number)}</td><td>${esc(invoice.supplier)}</td><td>${esc(invoice.client)}</td><td>${esc(invoice.address || "")}</td><td>${esc(invoice.district || "")}</td><td>${esc(invoice.city)}</td><td>${kg(invoice.weight)}</td></tr>`;
  }).join("");
  const hasContinuation = invoices.length > 18;
  const html = `
    <!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Conferência ${esc(route.name)}</title>
    <style>
      body{font-family:Arial,sans-serif;color:#111827;margin:18px 18px 32px;padding-bottom:14mm}
      h1{font-size:20px;margin:0 0 6px} p{margin:0 0 14px;color:#475569}
      .driver{font-size:18px;font-weight:900;color:#000;margin:10px 8px 14px 0;padding:8px 10px;border:2px solid #111827;display:inline-block}
      .note{border:1px solid #cbd5e1;padding:8px;margin:0 0 12px;font-size:12px}
      table{width:100%;border-collapse:collapse;font-size:11px}
      th,td{border:1px solid #cbd5e1;padding:6px;text-align:left}
      th{background:#e5e7eb;text-transform:uppercase;font-size:9px}
      .check{width:34px;height:18px;border:1px solid #111827;display:inline-block}
      .city-break td{height:8px;border-left:0;border-right:0;background:#fff}
      .continuation{position:fixed;left:50%;transform:translateX(-50%);bottom:3mm;border:2px solid #111827;padding:4px 12px;font-weight:900;font-size:13px;background:#fff}
      @page{size:A4 landscape;margin:10mm 10mm 18mm}
    </style></head><body>
    <h1>TPKLOG - Relatório de conferência da carga</h1>
    <p>Rota: ${esc(route.name)} | Data: ${esc(routeDate)} | Placa: ${esc(vehicle)} | NFs: ${invoices.length} | Ordenado por: ${sortBySupplier ? "Fornecedor" : "Cliente"}</p>
    <div class="driver">MOTORISTA: ${esc(driver)}</div>
    <div class="driver">AJUDANTE: ${esc(route.helperName || "Sem ajudante")}</div>
    ${route.observation ? `<div class="note"><strong>Orientação:</strong> ${esc(route.observation)}</div>` : ""}
    <table><thead><tr><th>OK</th><th>Conferência</th><th>Data NF</th><th>NF</th><th>Fornecedor</th><th>Cliente</th><th>Endereço</th><th>Bairro</th><th>Cidade</th><th>Peso</th></tr></thead>
    <tbody>${invoiceRows}</tbody></table>
    ${hasContinuation ? `<div class="continuation">CONTINUAÇÃO</div>` : ""}
    <script>window.print();<\/script></body></html>`;
  const win = window.open("", "_blank");
  if (!win) {
    alert("O navegador bloqueou a janela de impressão. Permita pop-ups para gerar o relatório.");
    return;
  }
  win.document.write(html);
  win.document.close();
}

function renderDriverCards() {
  document.querySelector("#driverCards").innerHTML = state.drivers.map(driver => {
    const invoices = filteredInvoices().filter(invoice => invoice.driverId === driver.id);
    const t = totals(invoices);
    return `
      <article class="card cadastro-card">
        <div class="card-head">
          <div>
            <strong>${esc(driverLabel(driver))}</strong>
            <small>${esc(driver.phone || "Sem telefone")} | CPF ${esc(driver.cpf || "não informado")}</small>
          </div>
          <button class="btn small ghost" data-edit-driver="${esc(driver.id)}" type="button">Editar</button>
        </div>
        <p class="helper">${esc(driver.address || "Endereço não informado")} ${driver.license ? `| CNH ${esc(driver.license)}` : ""}</p>
        <div class="document-actions">
          ${documentDownloadLink(driver.licenseFile, "CNH")}
          ${documentDownloadLink(driver.residenceFile, "Residência")}
        </div>
        <div class="metric-line">
          <div class="metric"><span>NFs</span><strong>${t.nfs}</strong></div>
          <div class="metric"><span>Receita</span><strong>${money(t.revenue)}</strong></div>
          <div class="metric"><span>Resultado</span><strong class="${t.result >= 0 ? "positive" : "negative"}">${money(t.result)}</strong></div>
        </div>
      </article>
    `;
  }).join("") || `<div class="empty">Cadastre motoristas para usar nas rotas.</div>`;

  document.querySelector("#helperCards").innerHTML = (state.helpers || []).map(helper => `
    <article class="card cadastro-card">
      <div class="card-head">
        <div>
          <strong>${esc(helper.name)}</strong>
          <small>${esc(helper.phone || "Sem telefone")} | CPF ${esc(helper.cpf || "não informado")}</small>
        </div>
        <button class="btn small ghost" data-edit-helper="${esc(helper.id)}" type="button">Editar</button>
      </div>
    </article>
  `).join("") || `<div class="empty">Cadastre ajudantes para vincular nas rotas.</div>`;
}

function renderVehicleCards() {
  document.querySelector("#vehicleCards").innerHTML = state.vehicles.map(vehicle => {
    const invoices = filteredInvoices().filter(invoice => invoice.vehicleId === vehicle.id);
    const t = totals(invoices);
    const driver = driverOf(vehicle.driverId)?.name || "Sem motorista vinculado";
    const loadTypes = [
      vehicle.refrigerated ? "refrigerada" : "",
      vehicle.frozen ? "congelada" : "",
      vehicle.dry !== false ? "seca" : ""
    ].filter(Boolean).join(", ") || "sem tipo de carga";
    return `
      <article class="card cadastro-card">
        <div class="card-head">
          <div>
            <strong>${esc(vehicle.name || vehicle.plate)}</strong>
            <small>${esc(vehicle.plate || "Sem placa")} | ${esc(vehicleTypeLabel(vehicle.type || vehicleTypeFromModel(vehicle.model || "")))} | ${esc(vehicle.capacity || "capacidade não informada")}</small>
          </div>
          <button class="btn small ghost" data-edit-vehicle="${esc(vehicle.id)}" type="button">Editar</button>
        </div>
        <p class="helper">${esc(driver)} | Carga ${esc(loadTypes)}</p>
        <div class="document-actions">
          ${documentDownloadLink(vehicle.vehicleDoc, "Documento")}
          ${documentDownloadLink(vehicle.anttDoc, "ANTT")}
        </div>
        <div class="metric-line">
          <div class="metric"><span>NFs</span><strong>${t.nfs}</strong></div>
          <div class="metric"><span>Receita</span><strong>${money(t.revenue)}</strong></div>
          <div class="metric"><span>Resultado</span><strong class="${t.result >= 0 ? "positive" : "negative"}">${money(t.result)}</strong></div>
        </div>
      </article>
    `;
  }).join("") || `<div class="empty">Cadastre veículos para montar rotas.</div>`;
}

function renderProducts() {
  const supplier = document.querySelector("#productSupplierFilter")?.value || "todos";
  const code = document.querySelector("#productCodeFilter")?.value || "";
  const name = document.querySelector("#productNameFilter")?.value || "";
  const barcode = document.querySelector("#productBarcodeFilter")?.value || "";
  const rows = sortedRows("products", Object.values(state.products || {}).filter(product =>
    (supplier === "todos" || product.supplier === supplier)
    && textHasAllWords(product.code, code)
    && textHasAllWords(product.name, name)
    && textHasAllWords(`${product.barcode || ""} ${product.dun14 || ""}`, barcode)
  ));
  document.querySelector("#productRows").innerHTML = rows.map(product => `
    <tr>
      <td>${esc(product.supplier)}</td>
      <td><strong>${esc(product.code)}</strong></td>
      <td>${esc(product.name)}</td>
      <td>${esc(product.unit || "")}</td>
      <td>${(product.totalQty || 0).toLocaleString("pt-BR", { maximumFractionDigits: 3 })}</td>
      <td>${money(product.lastUnitValue || 0)}</td>
      <td>${money(product.lastValue || 0)}</td>
      <td>${product.invoiceCount || 0}</td>
      <td>${esc(product.dun14 || "")}</td>
      <td><button class="btn small ghost" data-edit-product="${esc(product.id)}" type="button">Editar</button></td>
    </tr>
  `).join("") || `<tr><td colspan="10">Importe XMLs para formar o cadastro de produtos.</td></tr>`;

  renderProductLookup();
}

function renderProductLookup() {
  const productSupplier = document.querySelector("#productSupplierFilter")?.value || "todos";
  const productCode = document.querySelector("#productCodeFilter")?.value || "";
  const productName = document.querySelector("#productNameFilter")?.value || "";
  const productBarcode = document.querySelector("#productBarcodeFilter")?.value || "";
  const search = document.querySelector("#productInvoiceSearch")?.value || "";
  const qtyRaw = document.querySelector("#productInvoiceQty")?.value || "";
  const qty = qtyRaw === "" ? null : Number(qtyRaw);
  const supplier = document.querySelector("#productInvoiceSupplier")?.value || "todos";
  const nf = normalizeText(document.querySelector("#productInvoiceNf")?.value || "");
  const rows = [];
  state.invoices.forEach(invoice => {
    if (supplier !== "todos" && invoice.supplier !== supplier) return;
    if (productSupplier !== "todos" && invoice.supplier !== productSupplier) return;
    if (nf && !normalizeText(invoice.number).includes(nf)) return;
    (invoice.products || []).forEach(product => {
      const haystack = [product.code, product.name, product.barcode, product.dun14].filter(Boolean).join(" ");
      const qtyOk = qty === null || Math.abs((Number(product.qty) || 0) - qty) < 0.0001;
      const productOk = textHasAllWords(product.code, productCode)
        && textHasAllWords(product.name, productName)
        && textHasAllWords(`${product.barcode || ""} ${product.dun14 || ""}`, productBarcode)
        && textHasAllWords(haystack, search);
      if (productOk && qtyOk) {
        rows.push({
          number: invoice.number,
          issuedAt: invoice.issuedAt || invoice.insertedAt || invoice.month || "",
          cargoOrder: invoice.cargoOrder || "Ordem não informada",
          supplier: invoice.supplier,
          client: invoice.client,
          city: invoice.city,
          code: product.code || "",
          name: product.name || "",
          qty: Number(product.qty) || 0,
          unit: product.unit || ""
        });
      }
    });
  });

  document.querySelector("#productLookupRows").innerHTML = sortedRows("productLookup", rows).map(row => `
    <tr>
      <td><button class="link-btn" data-view-danfe="${esc(state.invoices.find(invoice => invoice.number === row.number && invoice.supplier === row.supplier)?.id || "")}" type="button">${esc(row.number)}</button></td>
      <td>${displayDate(row.issuedAt)}</td>
      <td>${esc(row.cargoOrder)}</td>
      <td>${esc(row.supplier)}</td>
      <td><strong>${esc(row.code)}</strong></td>
      <td>${esc(row.name)}</td>
      <td>${row.qty.toLocaleString("pt-BR", { maximumFractionDigits: 3 })}</td>
      <td>${esc(row.unit)}</td>
      <td>${esc(row.client)}</td>
      <td>${esc(row.city)}</td>
    </tr>
  `).join("") || `<tr><td colspan="10">Digite um produto, código ou quantidade para localizar as NFs.</td></tr>`;
}

function renderCargoOrders() {
  const groups = buildCargoOrderGroups(filteredInvoices());
  const rows = sortedRows("cargoOrders", groups);
  document.querySelector("#cargoOrderCount").textContent = `${groups.length} ordem(ns)`;

  if (!groups.length) {
    selectedCargoOrder = "";
    document.querySelector("#cargoOrderRows").innerHTML = `<tr><td colspan="7">Nenhuma ordem de carga no filtro atual.</td></tr>`;
    renderCargoOrderDetail(null);
    return;
  }

  if (!groups.some(group => group.cargoOrder === selectedCargoOrder)) {
    selectedCargoOrder = "";
  }

  document.querySelector("#cargoOrderRows").innerHTML = rows.map(group => `
    <tr class="clickable-row ${selectedCargoOrder === group.cargoOrder ? "selected-row" : ""}" data-select-cargo-order="${esc(group.cargoOrder)}">
      <td><button class="link-btn" data-select-cargo-order="${esc(group.cargoOrder)}" type="button">${esc(group.cargoOrder)}</button></td>
      <td>${esc(group.supplier)}</td>
      <td>${group.nfs}</td>
      <td><strong>${group.delivered}/${group.nfs}</strong> <span class="helper">(${percent(group.deliveredPct)})</span></td>
      <td><strong>${group.canhoto}/${group.nfs}</strong> <span class="helper">(${percent(group.canhotoPct)})</span></td>
      <td class="${group.pendingDelivery ? "negative" : "positive"}">${group.pendingDelivery}</td>
      <td class="${group.issues ? "negative" : "positive"}">${group.issues}</td>
    </tr>
  `).join("");

  renderCargoOrderDetail(groups.find(group => group.cargoOrder === selectedCargoOrder));
}

function buildCargoOrderGroups(invoices) {
  const map = {};
  invoices.forEach(invoice => {
    const key = (invoice.cargoOrder || "").trim() || "Ordem não informada";
    if (!map[key]) map[key] = { cargoOrder: key, rawCargoOrder: invoice.cargoOrder || "", invoices: [] };
    map[key].invoices.push(invoice);
  });
  return Object.values(map).map(group => {
    const stats = cargoOrderStats(group.invoices);
    return {
      ...group,
      ...stats,
      supplier: [...new Set(group.invoices.map(invoice => invoice.supplier).filter(Boolean))].join(", ") || "S/INFO"
    };
  });
}

function cargoOrderStats(invoices) {
  const total = invoices.length || 1;
  const delivered = invoices.filter(isDeliveredForCargoOrder).length;
  const returned = invoices.filter(invoice => returnStatuses.has(invoice.status)).length;
  const transit = invoices.filter(invoice => transitStatuses.has(invoice.status)).length;
  const deposit = invoices.filter(invoice => depositStatuses.has(invoice.status)).length;
  const canhoto = invoices.filter(invoice => invoice.canhoto).length;
  const partialProof = invoices.filter(invoice => invoice.partialReturnProof).length;
  const issues = invoices.filter(invoice => issueStatuses.has(invoice.status)).length;
  const pendingDelivery = invoices.filter(isPendingDeliveryForCargoOrder).length;
  return {
    nfs: invoices.length,
    delivered,
    returned,
    transit,
    deposit,
    canhoto,
    partialProof,
    withoutCanhoto: invoices.length - canhoto,
    issues,
    pendingDelivery,
    deliveredPct: delivered / total,
    returnedPct: returned / total,
    transitPct: transit / total,
    depositPct: deposit / total,
    canhotoPct: canhoto / total,
    partialProofPct: partialProof / total,
    withoutCanhotoPct: (invoices.length - canhoto) / total,
    pendingDeliveryPct: pendingDelivery / total,
    revenue: invoices.reduce((sum, invoice) => sum + invoice.freight, 0),
    avgDeliveryHours: averageDeliveryHours(invoices)
  };
}

function isDeliveredForCargoOrder(invoice) {
  return invoice.status === "Entregue" || invoice.status === "Entrega parcial";
}

function isPendingDeliveryForCargoOrder(invoice) {
  return !isDeliveredForCargoOrder(invoice) && !returnStatuses.has(invoice.status);
}

function renderCargoOrderDetail(group) {
  const dashboard = document.querySelector("#cargoOrderDashboard");
  const rows = document.querySelector("#cargoOrderInvoiceRows");
  if (!group) {
    document.querySelector("#cargoOrderTitle").textContent = "Dashboard da ordem";
    document.querySelector("#cargoOrderSubtitle").textContent = "Pesquise ou selecione uma ordem de carga";
    dashboard.innerHTML = `<div class="empty">Clique no número de uma ordem de carga para abrir o resumo dela.</div>`;
    rows.innerHTML = `<tr><td colspan="5">Sem NFs para exibir.</td></tr>`;
    return;
  }

  document.querySelector("#cargoOrderTitle").textContent = `Ordem ${group.cargoOrder}`;
  document.querySelector("#cargoOrderSubtitle").textContent = `${group.nfs} NF(s) | ${group.supplier} | frete ${money(group.revenue)}`;
  const filtered = cargoOrderDetailInvoices(group);
  dashboard.innerHTML = `
    <div class="cargo-actions">
      <button class="btn ghost" data-generate-picking-cargo-order="${esc(group.cargoOrder)}" type="button">Gerar picking desta ordem</button>
      <button class="btn ghost" data-select-cargo-order-filter="${esc(group.cargoOrder)}" type="button">Ver NFs desta ordem</button>
    </div>
    <div class="compact-kpi-grid">
      ${compactFilterKpi("Todas", group.nfs, "var(--blue)", "all")}
      ${compactFilterKpi("Pend. entrega", group.pendingDelivery, group.pendingDelivery ? "var(--red)" : "var(--green)", "pendingDelivery")}
      ${compactFilterKpi("Entregues", `${group.delivered}/${group.nfs}`, "var(--green)", "delivered")}
      ${compactFilterKpi("Devolvidas", group.returned, group.returned ? "var(--red)" : "var(--green)", "returned")}
      ${compactFilterKpi("Em trânsito", group.transit, "var(--amber)", "transit")}
      ${compactFilterKpi("No depósito", group.deposit, "var(--blue)", "deposit")}
      ${compactFilterKpi("Com canhoto", `${group.canhoto}/${group.nfs}`, "var(--green)", "canhoto")}
      ${compactFilterKpi("Sem canhoto", group.withoutCanhoto, group.withoutCanhoto ? "var(--red)" : "var(--green)", "withoutCanhoto")}
      ${compactFilterKpi("NF parcial", group.partialProof, group.partialProof ? "var(--amber)" : "var(--green)", "partialProof")}
      ${compactFilterKpi("Pendências", group.issues, group.issues ? "var(--red)" : "var(--green)", "issues")}
      ${compactKpi("Tempo médio", formatDurationHours(group.avgDeliveryHours), "var(--blue)")}
    </div>
    <div class="progress-list">
      ${progressRow("Entregue", group.deliveredPct, "var(--green)", group.delivered, group.nfs)}
      ${progressRow("Devolvida", group.returnedPct, "var(--red)", group.returned, group.nfs)}
      ${progressRow("Em trânsito", group.transitPct, "var(--amber)", group.transit, group.nfs)}
      ${progressRow("Com canhoto", group.canhotoPct, "var(--green)", group.canhoto, group.nfs)}
      ${progressRow("Com NF parcial", group.partialProofPct, "var(--amber)", group.partialProof, group.nfs)}
      ${progressRow("Sem canhoto", group.withoutCanhotoPct, "var(--red)", group.withoutCanhoto, group.nfs)}
      ${progressRow("Pend. entrega", group.pendingDeliveryPct, "var(--red)", group.pendingDelivery, group.nfs)}
      ${progressRow("No depósito", group.depositPct, "var(--blue)", group.deposit, group.nfs)}
    </div>
    <p class="helper cargo-filter-hint">Mostrando: ${esc(cargoOrderDetailFilterLabel(cargoOrderDetailFilter))} (${filtered.length} NF(s))</p>
  `;

  rows.innerHTML = sortedRows("cargoOrderInvoices", filtered).map(invoice => `
    <tr>
      <td><button class="link-btn" data-view-danfe="${invoice.id}" type="button">${esc(invoice.number)}</button></td>
      <td>${esc(invoice.client)}</td>
      <td>${esc(invoice.city)}</td>
      <td><button class="status status-btn ${statusClass(invoice.status)}" data-open-status="${invoice.id}" type="button">${esc(invoice.status)}</button></td>
      <td>
        <div class="file-cell">
          ${invoice.canhoto ? `<button class="file-chip" data-view-canhoto="${invoice.id}" type="button">Canhoto</button>` : `<span class="helper">Sem canhoto</span>`}
          ${invoice.partialReturnProof ? `<button class="file-chip warn" data-view-partial-proof="${invoice.id}" type="button">NF parcial</button>` : ""}
        </div>
      </td>
    </tr>
  `).join("") || `<tr><td colspan="5">Nenhuma NF nesta visão.</td></tr>`;
}

function compactKpi(label, value, color) {
  return `
    <div class="compact-kpi" style="border-left-color:${color}">
      <span>${label}</span>
      <strong>${value}</strong>
    </div>
  `;
}

function compactFilterKpi(label, value, color, filter) {
  return `
    <button class="compact-kpi compact-kpi-button ${cargoOrderDetailFilter === filter ? "active" : ""}" style="border-left-color:${color}" data-cargo-detail-filter="${filter}" type="button">
      <span>${label}</span>
      <strong>${value}</strong>
    </button>
  `;
}

function cargoOrderDetailFilterLabel(filter) {
  return {
    all: "todas as NFs",
    pendingDelivery: "pendentes de entrega",
    delivered: "entregues",
    returned: "devolvidas/refaturadas",
    transit: "em trânsito",
    deposit: "paradas no depósito",
    canhoto: "com canhoto",
    withoutCanhoto: "sem canhoto",
    partialProof: "com NF parcial",
    issues: "com pendências"
  }[filter] || "todas as NFs";
}

function cargoOrderDetailInvoices(group) {
  const invoices = group?.invoices || [];
  if (cargoOrderDetailFilter === "pendingDelivery") return invoices.filter(isPendingDeliveryForCargoOrder);
  if (cargoOrderDetailFilter === "delivered") return invoices.filter(isDeliveredForCargoOrder);
  if (cargoOrderDetailFilter === "returned") return invoices.filter(invoice => returnStatuses.has(invoice.status));
  if (cargoOrderDetailFilter === "transit") return invoices.filter(invoice => transitStatuses.has(invoice.status));
  if (cargoOrderDetailFilter === "deposit") return invoices.filter(invoice => depositStatuses.has(invoice.status));
  if (cargoOrderDetailFilter === "canhoto") return invoices.filter(invoice => invoice.canhoto);
  if (cargoOrderDetailFilter === "withoutCanhoto") return invoices.filter(invoice => !invoice.canhoto);
  if (cargoOrderDetailFilter === "partialProof") return invoices.filter(invoice => invoice.partialReturnProof);
  if (cargoOrderDetailFilter === "issues") return invoices.filter(invoice => issueStatuses.has(invoice.status));
  return invoices;
}

function progressRow(label, ratio, color, count, total) {
  const value = Math.round((ratio || 0) * 100);
  const detail = Number.isFinite(count) && Number.isFinite(total) ? `${count}/${total} (${value}%)` : `${value}%`;
  return `
    <div class="progress-row">
      <span>${label}</span>
      <div class="bar-track"><div class="bar-fill" style="width:${Math.max(value, value ? 6 : 0)}%; background:${color}"></div></div>
      <strong>${detail}</strong>
    </div>
  `;
}

function percent(ratio) {
  return `${Math.round((ratio || 0) * 100)}%`;
}

function renderFreightRules() {
  const rows = sortedRows("freightRules", state.freightRules || []);
  document.querySelector("#freightRuleRows").innerHTML = rows.map(rule => `
    <tr data-freight-rule-id="${esc(rule.id)}">
      <td><input data-rule-field="supplier" value="${esc(rule.supplier)}" placeholder="Fornecedor ou PADRÃO"></td>
      <td>
        <select data-rule-field="region">
          <option value="JF" ${rule.region === "JF" ? "selected" : ""}>JF</option>
          <option value="INT" ${rule.region === "INT" ? "selected" : ""}>Demais cidades</option>
          <option value="TODOS" ${rule.region === "TODOS" ? "selected" : ""}>Todas</option>
        </select>
      </td>
      <td>
        <select data-rule-field="basis">
          <option value="percentGoods" ${rule.basis === "percentGoods" ? "selected" : ""}>% mercadoria</option>
          <option value="perKg" ${rule.basis === "perKg" ? "selected" : ""}>R$/kg</option>
          <option value="fixed" ${rule.basis === "fixed" ? "selected" : ""}>Fixo por NF</option>
        </select>
      </td>
      <td><input data-rule-field="value" type="number" min="0" step="0.0001" value="${rule.value}"></td>
      <td><input data-rule-field="note" value="${esc(rule.note || "")}" placeholder="Contrato / observação"></td>
      <td><input data-rule-field="active" type="checkbox" ${rule.active ? "checked" : ""}></td>
      <td><button class="btn small ghost" data-remove-freight-rule="${esc(rule.id)}" type="button">Remover</button></td>
    </tr>
  `).join("");
}

function renderRouteCostRules() {
  document.querySelector("#helperCostSetting").value = Number(state.routeCostSettings?.helperCost ?? defaultRouteCostSettings.helperCost);
  document.querySelector("#overnightCostSetting").value = Number(state.routeCostSettings?.overnightCost ?? defaultRouteCostSettings.overnightCost);
  const rows = sortedRows("routeCostRules", normalizeRouteCostRules(state.routeCostRules));
  document.querySelector("#routeCostRuleRows").innerHTML = rows.map(rule => `
    <tr data-route-cost-rule-id="${esc(rule.id)}">
      <td>
        <select data-cost-rule-field="vehicleType">
          <option value="utilitario" ${rule.vehicleType === "utilitario" ? "selected" : ""}>Utilitário até 650kg</option>
          <option value="van" ${rule.vehicleType === "van" ? "selected" : ""}>Van 1500kg</option>
          <option value="caminhao34" ${rule.vehicleType === "caminhao34" ? "selected" : ""}>Caminhão 3/4 3500kg</option>
        </select>
      </td>
      <td>
        <select data-cost-rule-field="loadType">
          <option value="seco" ${rule.loadType === "seco" ? "selected" : ""}>Seco/térmico</option>
          <option value="refrigerado" ${rule.loadType === "refrigerado" ? "selected" : ""}>Refrigerado/congelado</option>
        </select>
      </td>
      <td><input data-cost-rule-field="daily" type="number" min="0" step="0.01" value="${rule.daily}"></td>
      <td><input data-cost-rule-field="kmRate" type="number" min="0" step="0.0001" value="${rule.kmRate}"></td>
      <td><input data-cost-rule-field="jfDaily" type="number" min="0" step="0.01" value="${rule.jfDaily}"></td>
      <td><input data-cost-rule-field="active" type="checkbox" ${rule.active ? "checked" : ""}></td>
      <td><button class="btn small ghost" data-remove-route-cost-rule="${esc(rule.id)}" type="button">Remover</button></td>
    </tr>
  `).join("");
}

function readRouteCostRulesFromTable() {
  return [...document.querySelectorAll("#routeCostRuleRows tr")].map(row => {
    const value = field => row.querySelector(`[data-cost-rule-field="${field}"]`);
    return {
      id: row.dataset.routeCostRuleId || `route-cost-${Date.now()}-${Math.random().toString(16).slice(2)}`,
      vehicleType: value("vehicleType").value,
      loadType: value("loadType").value,
      daily: Number(value("daily").value) || 0,
      kmRate: Number(value("kmRate").value) || 0,
      jfDaily: Number(value("jfDaily").value) || 0,
      active: value("active").checked
    };
  });
}

function saveRouteCostRulesFromTable() {
  state.routeCostSettings = {
    helperCost: Number(document.querySelector("#helperCostSetting").value) || 0,
    overnightCost: Number(document.querySelector("#overnightCostSetting").value) || 0
  };
  state.routeCostRules = normalizeRouteCostRules(readRouteCostRulesFromTable());
  state.routes.forEach(route => {
    if (!(Number(route.actualCost) || 0)) {
      route.predictedCost = calculatePredictedRouteCost(route);
      route.cost = routeCost(route);
    }
  });
  saveState();
  render();
  showToast("Tabela de custo de viagem salva e previsões recalculadas.");
}

function addRouteCostRule() {
  state.routeCostRules.push({
    id: `route-cost-${Date.now()}`,
    vehicleType: "utilitario",
    loadType: "seco",
    daily: 0,
    kmRate: 0,
    jfDaily: 0,
    active: true
  });
  renderRouteCostRules();
}

function resetRouteCostRules() {
  state.routeCostRules = normalizeRouteCostRules(structuredClone(defaultRouteCostRules));
  state.routeCostSettings = structuredClone(defaultRouteCostSettings);
  state.routes.forEach(route => {
    if (!(Number(route.actualCost) || 0)) {
      route.predictedCost = calculatePredictedRouteCost(route);
      route.cost = routeCost(route);
    }
  });
  saveState();
  render();
  showToast("Tabela de custo de viagem padrão restaurada.");
}

function freightBasisLabel(value) {
  if (value === "percentGoods") return "% mercadoria";
  if (value === "fixed") return "Fixo por NF";
  return "R$/kg";
}

function readFreightRulesFromTable() {
  return [...document.querySelectorAll("#freightRuleRows tr")].map(row => {
    const value = field => row.querySelector(`[data-rule-field="${field}"]`);
    return {
      id: row.dataset.freightRuleId || `rule-${Date.now()}-${Math.random().toString(16).slice(2)}`,
      supplier: value("supplier").value.trim().toUpperCase() || "PADRÃO",
      region: value("region").value,
      basis: value("basis").value,
      value: Number(value("value").value) || 0,
      note: value("note").value.trim(),
      active: value("active").checked
    };
  });
}

function saveFreightRulesFromTable() {
  state.freightRules = normalizeFreightRules(readFreightRulesFromTable());
  activeFreightRules = state.freightRules;
  recalculateAllFreights();
  saveState();
  render();
  showToast("Tabela de frete salva e NFs recalculadas.");
}

function addFreightRule() {
  state.freightRules.push({
    id: `rule-${Date.now()}`,
    supplier: "NOVO FORNECEDOR",
    region: "TODOS",
    basis: "perKg",
    value: 0,
    active: true,
    note: ""
  });
  renderFreightRules();
}

function resetFreightRules() {
  state.freightRules = normalizeFreightRules(structuredClone(defaultFreightRules));
  activeFreightRules = state.freightRules;
  recalculateAllFreights();
  saveState();
  render();
  showToast("Tabela de frete padrão restaurada.");
}

function renderXmlRules() {
  const rows = sortedRows("xmlRules", normalizeXmlRules(state.xmlRules));
  document.querySelector("#xmlRuleRows").innerHTML = rows.map(rule => `
    <tr data-xml-rule-id="${esc(rule.id)}">
      <td>
        <select data-xml-rule-field="field">
          <option value="cargoOrder" ${rule.field === "cargoOrder" ? "selected" : ""}>Ordem de carga</option>
          <option value="orderNumber" ${rule.field === "orderNumber" ? "selected" : ""}>Número do pedido</option>
          <option value="seller" ${rule.field === "seller" ? "selected" : ""}>Vendedor</option>
          <option value="clientCode" ${rule.field === "clientCode" ? "selected" : ""}>Código do cliente</option>
        </select>
      </td>
      <td><input data-xml-rule-field="supplier" value="${esc(rule.supplier)}" placeholder="ITA, DEC, DVL ou TODOS"></td>
      <td>
        <select data-xml-rule-field="mode">
          <option value="afterMarker" ${rule.mode === "afterMarker" ? "selected" : ""}>Após marcador</option>
          <option value="regex" ${rule.mode === "regex" ? "selected" : ""}>Expressão regular</option>
          <option value="manual" ${rule.mode === "manual" ? "selected" : ""}>Manual</option>
        </select>
      </td>
      <td><input data-xml-rule-field="marker" value="${esc(rule.marker || rule.fallbackRegex || "")}" placeholder="Ex: CG.: ou NroCarga:"></td>
      <td>
        <select data-xml-rule-field="missingAction">
          <option value="manual" ${rule.missingAction === "manual" ? "selected" : ""}>Usar manual ou ordem não informada</option>
          <option value="unknown" ${rule.missingAction === "unknown" ? "selected" : ""}>Ordem não informada</option>
          <option value="ignore" ${rule.missingAction === "ignore" ? "selected" : ""}>Deixar em branco</option>
        </select>
      </td>
      <td><input data-xml-rule-field="active" type="checkbox" ${rule.active ? "checked" : ""}></td>
      <td><button class="btn small ghost" data-remove-xml-rule="${esc(rule.id)}" type="button">Remover</button></td>
    </tr>
  `).join("");
}

function readXmlRulesFromTable() {
  return [...document.querySelectorAll("#xmlRuleRows tr")].map(row => {
    const value = field => row.querySelector(`[data-xml-rule-field="${field}"]`);
    const mode = value("mode").value;
    const marker = value("marker").value.trim();
    return {
      id: row.dataset.xmlRuleId || `xml-rule-${Date.now()}-${Math.random().toString(16).slice(2)}`,
      field: value("field").value,
      supplier: value("supplier").value.trim().toUpperCase() || "TODOS",
      mode,
      marker: mode === "regex" ? "" : marker,
      fallbackRegex: mode === "regex" ? marker : "",
      missingAction: value("missingAction").value,
      active: value("active").checked
    };
  });
}

function saveXmlRulesFromTable() {
  state.xmlRules = normalizeXmlRules(readXmlRulesFromTable());
  activeXmlRules = state.xmlRules;
  saveState();
  renderXmlRules();
  updateSortHeaders();
  showToast("Regras de tratamento de XML salvas.");
}

function addXmlRule() {
  state.xmlRules.push({
    id: `xml-rule-${Date.now()}`,
    field: "cargoOrder",
    supplier: "NOVO FORNECEDOR",
    mode: "afterMarker",
    marker: "",
    missingAction: "manual",
    active: true
  });
  renderXmlRules();
  updateSortHeaders();
}

function resetXmlRules() {
  state.xmlRules = normalizeXmlRules(structuredClone(defaultXmlRules));
  activeXmlRules = state.xmlRules;
  saveState();
  renderXmlRules();
  updateSortHeaders();
  showToast("Regras padrão de tratamento de XML restauradas.");
}

function performanceCard(title, subtitle, t) {
  return `
    <article class="card">
      <div class="card-head">
        <div>
          <strong>${title}</strong>
          <small>${subtitle}</small>
        </div>
      </div>
      <div class="metric-line">
        <div class="metric"><span>NFs</span><strong>${t.nfs}</strong></div>
        <div class="metric"><span>Entregues</span><strong>${t.delivered}</strong></div>
        <div class="metric"><span>Ocorrências</span><strong>${t.issues}</strong></div>
        <div class="metric"><span>Receita</span><strong>${money(t.revenue)}</strong></div>
        <div class="metric"><span>Custo</span><strong>${money(t.cost)}</strong></div>
        <div class="metric"><span>Resultado</span><strong class="${t.result >= 0 ? "positive" : "negative"}">${money(t.result)}</strong></div>
      </div>
    </article>
  `;
}

function documentDownloadLink(file, label) {
  if (!file?.dataUrl) return `<span class="helper">Sem ${esc(label)}</span>`;
  return `<a class="file-chip" href="${file.dataUrl}" download="${esc(file.name || label)}" target="_blank" rel="noopener">${esc(label)}</a>`;
}

function duplicatePerson(list, person, label) {
  const name = normalizeText(person.name);
  const cpf = onlyDigits(person.cpf);
  const phone = onlyDigits(person.phone);
  const duplicate = list.find(item => item.id !== person.id && (
    (cpf && onlyDigits(item.cpf) === cpf)
    || (phone && onlyDigits(item.phone) === phone)
    || (name && normalizeText(item.name) === name)
  ));
  if (duplicate) {
    showToast(`${label} já cadastrado: ${duplicate.name}.`, "warn");
    return true;
  }
  return false;
}

async function storedFormFile(form, name, current) {
  const file = form.elements[name]?.files?.[0];
  return file ? fileToStoredAttachment(file, "cadastro") : (current || null);
}

function resetForm(form) {
  form.reset();
  if (form.elements.id) form.elements.id.value = "";
}

function upsertImportedDriver(row) {
  const name = (sheetField(row, ["NOME", "MOTORISTA", "DRIVER", "NOME MOTORISTA"]) || "").trim();
  const cpf = onlyDigits(sheetField(row, ["CPF", "CPF MOTORISTA", "DOCUMENTO"]));
  const phone = (sheetField(row, ["TELEFONE", "TEL", "CELULAR", "FONE"]) || "").trim();
  if (!name || !cpf || !phone) return false;
  const existing = state.drivers.find(item => onlyDigits(item.cpf) === cpf || normalizeText(item.name) === normalizeText(name));
  const driver = {
    ...(existing || {}),
    id: existing?.id || `m${Date.now()}${Math.random().toString(16).slice(2)}`,
    name,
    nickname: (sheetField(row, ["APELIDO", "NOME CURTO", "ALIAS"]) || existing?.nickname || "").trim(),
    cpf,
    phone,
    license: (sheetField(row, ["CNH", "CARTEIRA", "HABILITACAO", "HABILITAÇÃO"]) || existing?.license || "").trim(),
    address: (sheetField(row, ["ENDERECO", "ENDEREÇO", "RUA", "LOGRADOURO"]) || existing?.address || "").trim()
  };
  if (existing) Object.assign(existing, driver);
  else state.drivers.push(driver);
  return true;
}

function vehicleTypeFromSpreadsheet(value) {
  const text = normalizeText(value);
  if (text.includes("VAN")) return "van";
  if (text.includes("VUC")) return "vuc";
  if (text.includes("TRUCK")) return "truck";
  if (text.includes("TOCO")) return "toco";
  if (text.includes("3 4") || text.includes("3/4") || text.includes("34")) return "caminhao34";
  return "utilitario";
}

function upsertImportedVehicle(row) {
  const plate = (sheetField(row, ["PLACA", "VEICULO", "VEÍCULO", "CARRO"]) || "").trim().toUpperCase();
  if (!plate) return false;
  const existing = state.vehicles.find(item => normalizeText(item.plate) === normalizeText(plate));
  const driverName = sheetField(row, ["MOTORISTA", "NOME MOTORISTA", "DRIVER"]);
  const driver = state.drivers.find(item => normalizeText(item.name) === normalizeText(driverName));
  const type = vehicleTypeFromSpreadsheet(sheetField(row, ["TIPO", "TIPO VEICULO", "TIPO VEÍCULO", "MODELO"]));
  const name = (sheetField(row, ["NOME", "NOME VEICULO", "NOME VEÍCULO", "APELIDO", "APELIDO VEICULO", "APELIDO VEÍCULO"]) || existing?.name || "").trim();
  const vehicle = {
    ...(existing || {}),
    id: existing?.id || `v${Date.now()}${Math.random().toString(16).slice(2)}`,
    plate,
    name,
    type,
    model: vehicleTypeLabel(type),
    capacity: (sheetField(row, ["CAPACIDADE", "PESO", "KG"]) || existing?.capacity || "").toString(),
    driverId: driver?.id || existing?.driverId || "",
    refrigerated: /SIM|REFRIG/i.test(sheetField(row, ["REFRIGERADA", "REFRIGERADO", "FRIO"]) || ""),
    frozen: /SIM|CONGEL/i.test(sheetField(row, ["CONGELADA", "CONGELADO"]) || ""),
    dry: !/NAO|NÃO/i.test(sheetField(row, ["SECA", "SECO"]) || "")
  };
  if (existing) Object.assign(existing, vehicle);
  else state.vehicles.push(vehicle);
  return true;
}

async function importRegistrySpreadsheet(files, type) {
  let imported = 0;
  for (const file of files) {
    const rows = await spreadsheetRows(file);
    rows.forEach(row => {
      imported += type === "driver" ? Number(upsertImportedDriver(row)) : Number(upsertImportedVehicle(row));
    });
  }
  saveState();
  refreshFilters();
  render();
  showToast(`${imported} cadastro(s) importado(s).`, imported ? "success" : "warn");
}

async function saveDriver(form) {
  const data = Object.fromEntries(new FormData(form));
  const driver = {
    id: data.id || `m${Date.now()}`,
    name: (data.name || "").trim(),
    nickname: (data.nickname || "").trim(),
    cpf: onlyDigits(data.cpf),
    phone: (data.phone || "").trim(),
    address: (data.address || "").trim(),
    license: (data.license || "").trim()
  };
  if (!driver.name || !driver.cpf || !driver.phone) {
    showToast("Preencha nome, CPF e telefone do motorista.", "warn");
    return false;
  }
  const isEditingDriver = Boolean(data.id && byId(state.drivers, data.id));
  const sameNameDriver = state.drivers.find(item => item.id !== driver.id && normalizeText(item.name) === normalizeText(driver.name));
  const sameCpfDriver = state.drivers.find(item => item.id !== driver.id && driver.cpf && onlyDigits(item.cpf) === driver.cpf);
  if (!isEditingDriver && sameNameDriver) driver.id = sameNameDriver.id;
  if (!isEditingDriver && sameCpfDriver && normalizeText(sameCpfDriver.name) === normalizeText(driver.name)) {
    driver.id = sameCpfDriver.id;
  }
  if (duplicatePerson(state.drivers, driver, "Motorista")) return false;
  const current = byId(state.drivers, driver.id) || {};
  driver.licenseFile = await storedFormFile(form, "licenseFile", current.licenseFile);
  driver.residenceFile = await storedFormFile(form, "residenceFile", current.residenceFile);
  const index = state.drivers.findIndex(item => item.id === driver.id);
  if (index >= 0) state.drivers[index] = { ...current, ...driver };
  else state.drivers.push(driver);
  saveState();
  refreshFilters();
  render();
  showToast("Motorista salvo.");
  resetForm(form);
  return true;
}

async function saveHelper(form) {
  state.helpers = state.helpers || [];
  const data = Object.fromEntries(new FormData(form));
  const helper = {
    id: data.id || `h${Date.now()}`,
    name: (data.name || "").trim(),
    cpf: onlyDigits(data.cpf),
    phone: (data.phone || "").trim()
  };
  if (!helper.name || !helper.cpf || !helper.phone) {
    showToast("Preencha nome, CPF e telefone do ajudante.", "warn");
    return false;
  }
  if (duplicatePerson(state.helpers || [], helper, "Ajudante")) return false;
  const index = (state.helpers || []).findIndex(item => item.id === helper.id);
  if (index >= 0) state.helpers[index] = helper;
  else state.helpers.push(helper);
  saveState();
  refreshFilters();
  render();
  showToast("Ajudante salvo.");
  resetForm(form);
  return true;
}

async function saveVehicle(form) {
  const data = Object.fromEntries(new FormData(form));
  const plate = (data.plate || "").trim().toUpperCase();
  if (!plate) {
    showToast("Preencha a placa do veículo.", "warn");
    return false;
  }
  const id = data.id || `v${Date.now()}`;
  const normalizedPlate = normalizeText(plate);
  const duplicate = state.vehicles.find(vehicle => vehicle.id !== id && normalizeText(vehicle.plate) === normalizedPlate);
  if (duplicate) {
    showToast(`Veículo já cadastrado: ${duplicate.plate}.`, "warn");
    return false;
  }
  const current = byId(state.vehicles, id) || {};
  const type = data.type || current.type || "utilitario";
  const vehicle = {
    ...current,
    id,
    plate,
    type,
    model: vehicleTypeLabel(type),
    name: (data.name || "").trim(),
    capacity: (data.capacity || "").trim(),
    driverId: data.driverId === "todos" ? "" : (data.driverId || ""),
    refrigerated: Boolean(data.refrigerated),
    frozen: Boolean(data.frozen),
    dry: Boolean(data.dry),
    monthlyCost: Number(current.monthlyCost) || 0,
    vehicleDoc: await storedFormFile(form, "vehicleDoc", current.vehicleDoc),
    anttDoc: await storedFormFile(form, "anttDoc", current.anttDoc)
  };
  const index = state.vehicles.findIndex(item => item.id === id);
  if (index >= 0) state.vehicles[index] = vehicle;
  else state.vehicles.push(vehicle);
  saveState();
  refreshFilters();
  render();
  showToast("Veículo salvo.");
  resetForm(form);
  return true;
}

function editDriver(id) {
  const driver = byId(state.drivers, id);
  const form = document.querySelector("#driverForm");
  if (!driver || !form) return;
  form.elements.id.value = driver.id;
  form.elements.name.value = driver.name || "";
  form.elements.nickname.value = driver.nickname || "";
  form.elements.cpf.value = driver.cpf || "";
  form.elements.phone.value = driver.phone || "";
  form.elements.address.value = driver.address || "";
  form.elements.license.value = driver.license || "";
  setView("motoristas");
  form.scrollIntoView({ behavior: "smooth", block: "start" });
}

function editHelper(id) {
  const helper = byId(state.helpers || [], id);
  const form = document.querySelector("#helperForm");
  if (!helper || !form) return;
  form.elements.id.value = helper.id;
  form.elements.name.value = helper.name || "";
  form.elements.cpf.value = helper.cpf || "";
  form.elements.phone.value = helper.phone || "";
  setView("motoristas");
  form.scrollIntoView({ behavior: "smooth", block: "start" });
}

function editVehicle(id) {
  const vehicle = byId(state.vehicles, id);
  const form = document.querySelector("#vehicleForm");
  if (!vehicle || !form) return;
  form.elements.id.value = vehicle.id;
  form.elements.plate.value = vehicle.plate || "";
  form.elements.name.value = vehicle.name || "";
  form.elements.type.value = vehicle.type || vehicleTypeFromModel(vehicle.model || "");
  form.elements.capacity.value = vehicle.capacity || "";
  form.elements.driverId.value = vehicle.driverId || "todos";
  form.elements.refrigerated.checked = Boolean(vehicle.refrigerated);
  form.elements.frozen.checked = Boolean(vehicle.frozen);
  form.elements.dry.checked = vehicle.dry !== false;
  setView("veiculos");
  form.scrollIntoView({ behavior: "smooth", block: "start" });
}

function startDriverLocationTracking(driverId) {
  if (!driverId || !navigator.geolocation || currentSession?.role !== "motorista") return;
  if (driverLocationWatchId) return;
  driverLocationWatchId = navigator.geolocation.watchPosition(position => {
    state.driverLocations = state.driverLocations || {};
    state.driverLocations[driverId] = {
      lat: position.coords.latitude,
      lng: position.coords.longitude,
      accuracy: Math.round(position.coords.accuracy || 0),
      at: new Date().toLocaleString("pt-BR")
    };
    saveState();
  }, () => {
    showToast("GPS não autorizado. Ative a localização para a torre acompanhar o carro.", "warn");
  }, {
    enableHighAccuracy: true,
    maximumAge: 120000,
    timeout: 15000
  });
}

function renderMobile() {
  const selected = currentSession?.role === "motorista" && currentSession.driverId
    ? currentSession.driverId
    : document.querySelector("#mobileDriver").value;
  const driverId = selected === "todos" ? state.drivers[0]?.id : selected;
  if (driverId) document.querySelector("#mobileDriver").value = driverId;
  startDriverLocationTracking(driverId);
  const driverRoutes = state.routes.filter(route => route.driverId === driverId);
  const routeIdsForDriver = new Set(driverRoutes.map(route => route.id));
  const driverInvoices = state.invoices.filter(invoice => routeIdsForDriver.has(invoice.routeId));
  const invoices = driverInvoices.filter(invoice =>
    !finalRouteStatuses.has(invoice.status)
    && !issueStatuses.has(invoice.status)
  );
  const doneInvoices = driverInvoices.filter(invoice => !invoices.some(open => open.id === invoice.id) && invoice.status !== "Recebida").slice(-20).reverse();
  const previousExpenseRoute = document.querySelector("#mobileExpenseRoute").value || "todos";
  const previousExpenseSupplier = document.querySelector("#mobileExpenseSupplier").value || "todos";
  const previousExpenseInvoice = document.querySelector("#mobileExpenseInvoice").value || "todos";
  fillSelect(document.querySelector("#mobileExpenseRoute"), driverRoutes, "Selecione a rota");
  fillSelect(document.querySelector("#mobileExpenseSupplier"), [...new Set(state.invoices.map(invoice => invoice.supplier).filter(Boolean))].sort(), "Selecione o fornecedor");
  setSelectIfAvailable(document.querySelector("#mobileExpenseRoute"), previousExpenseRoute);
  setSelectIfAvailable(document.querySelector("#mobileExpenseSupplier"), previousExpenseSupplier);
  const expenseRoute = document.querySelector("#mobileExpenseRoute").value;
  const expenseSupplier = document.querySelector("#mobileExpenseSupplier").value;
  const expenseRouteIds = new Set(driverRoutes.map(route => route.id));
  const expenseInvoices = state.invoices.filter(invoice =>
    ((!expenseRoute || expenseRoute === "todos") ? expenseRouteIds.has(invoice.routeId) : invoice.routeId === expenseRoute) &&
    (!expenseSupplier || expenseSupplier === "todos" || invoice.supplier === expenseSupplier)
  );
  fillSelect(document.querySelector("#mobileExpenseInvoice"), expenseInvoices.map(invoice => ({
    id: invoice.id,
    name: `NF ${invoice.number} - ${invoice.client}`
  })), "Selecione se for despesa de cliente");
  setSelectIfAvailable(document.querySelector("#mobileExpenseInvoice"), previousExpenseInvoice);

  const statusButton = (invoice, status, label) => {
    const active = invoice.status === status;
    return `<button class="btn small ${active ? "mobile-status-active" : "ghost"}" data-mobile-status="${invoice.id}:${status}" type="button">${label}</button>`;
  };

  document.querySelector("#mobileStops").innerHTML = `
    <h3 class="mobile-section-title">Entregas pendentes</h3>
    ${invoices.map(invoice => `
    <article class="mobile-card">
      <h3>NF <button class="link-btn" data-view-danfe="${invoice.id}" type="button">${esc(invoice.number)}</button></h3>
      <strong>${invoice.client}</strong>
      <p>${invoice.address ? `${esc(invoice.address)} | ` : ""}${invoice.city} | ${invoice.supplier}</p>
      <p>${invoice.address ? `<a href="${mapUrl(invoice)}" target="_blank" rel="noopener">Abrir endereço no GPS</a>` : ""}</p>
      <p><span class="status ${statusClass(invoice.status)}">${invoice.status}</span>${invoice.statusPhotos?.length ? ` <span class="helper">${invoice.statusPhotos.length} foto(s)</span>` : ""}</p>
      <div class="mobile-actions">
        ${statusButton(invoice, "Entregue", "Entregue")}
        ${statusButton(invoice, "Local fechado", "Local fechado")}
        ${statusButton(invoice, "Devolução parcial", "Dev. parcial")}
        ${statusButton(invoice, "Não deu tempo", "Sem tempo")}
        ${statusButton(invoice, "NF refaturada", "NF refaturada")}
      </div>
      <button class="btn small ghost wide-mobile-action" data-open-mobile-picking="${esc(invoice.id)}" type="button">Conferir produtos da NF</button>
    </article>
  `).join("") || `<div class="mobile-card">Nenhuma entrega pendente para este motorista.</div>`}`;

  document.querySelector("#mobileDoneStops").innerHTML = `
    <h3 class="mobile-section-title">Entregas registradas</h3>
    ${doneInvoices.map(invoice => `
      <article class="mobile-card compact">
        <h3>NF <button class="link-btn" data-view-danfe="${invoice.id}" type="button">${esc(invoice.number)}</button></h3>
        <strong>${esc(invoice.client)}</strong>
        <p>${esc(invoice.city || "")} | ${esc(invoice.supplier || "")}</p>
        <p><span class="status ${statusClass(invoice.status)}">${esc(invoice.status)}</span>${invoice.newInvoiceNumber ? ` <span class="helper">Nova NF: ${esc(invoice.newInvoiceNumber)}</span>` : ""}</p>
        <button class="btn small ghost" data-open-status="${invoice.id}" type="button">Revisar status</button>
        <button class="btn small ghost" data-open-mobile-picking="${esc(invoice.id)}" type="button">Conferir produtos</button>
      </article>
    `).join("") || `<div class="mobile-card">Nenhuma entrega registrada nesta rota ainda.</div>`}`;

  const expenses = (state.expenseProofs || []).filter(item => !driverId || item.driverId === driverId).slice(-12).reverse();
  document.querySelector("#mobileExpenseList").innerHTML = expenses.map(item => `
    <div class="mobile-expense-item">
      <strong>${esc(item.type)} | ${esc(item.supplier || "Fornecedor não informado")}</strong>
      <div>${money(item.amount || 0)} | ${esc(item.routeName || "Sem rota")} | ${esc(item.driverName || "")}${item.invoiceNumber ? ` | NF ${esc(item.invoiceNumber)}` : ""}</div>
      <div>${esc(item.note || "Sem observação")} | ${esc(item.createdAt)}</div>
      ${item.file ? `<a href="${attachmentUrl(item.file)}" target="_blank" rel="noopener">Ver comprovante</a>` : ""}
    </div>
  `).join("") || `<div class="mobile-expense-item">Nenhum comprovante de gasto lançado.</div>`;
  renderMobileMode();
  renderBoardingConference(driverId);
}

function setMobileMode(mode) {
  mobileMode = mode === "embarque" ? "embarque" : "rota";
  localStorage.setItem("tpklog.mobileMode.v1", mobileMode);
  renderMobileMode();
}

function renderMobileMode() {
  const routePanel = document.querySelector("#mobileRoutePanel");
  const boardingPanel = document.querySelector("#mobileBoardingPanel");
  if (!routePanel || !boardingPanel) return;
  routePanel.classList.toggle("hidden", mobileMode !== "rota");
  boardingPanel.classList.toggle("hidden", mobileMode !== "embarque");
  document.querySelectorAll("[data-mobile-mode]").forEach(button => {
    const active = button.dataset.mobileMode === mobileMode;
    button.classList.toggle("ghost", !active);
  });
}

function todayRoutesForDriver(driverId) {
  const today = todayDateKey();
  return state.routes.filter(route => route.driverId === driverId && dateKeyFromAny(route.date) === today);
}

function boardingInvoicesForDriver(driverId) {
  const routeIds = new Set(todayRoutesForDriver(driverId).map(route => route.id));
  return state.invoices.filter(invoice => routeIds.has(invoice.routeId));
}

function renderBoardingConference(driverId) {
  const summary = document.querySelector("#boardingSummary");
  const target = document.querySelector("#boardingInvoices");
  if (!summary || !target) return;
  const routes = todayRoutesForDriver(driverId);
  const invoices = boardingInvoicesForDriver(driverId);
  const checks = state.boardingChecks || {};
  const checked = invoices.filter(invoice => checks[invoice.id]?.done);
  summary.innerHTML = `
    <div class="boarding-metrics">
      <div><span>Rotas hoje</span><strong>${routes.length}</strong></div>
      <div><span>NFs</span><strong>${invoices.length}</strong></div>
      <div><span>Conferidas</span><strong>${checked.length}/${invoices.length}</strong></div>
      <div><span>Pendentes</span><strong>${Math.max(0, invoices.length - checked.length)}</strong></div>
    </div>
  `;
  target.innerHTML = invoices.map(invoice => {
    const check = checks[invoice.id];
    return `
      <article class="mobile-card compact ${check?.done ? "boarding-ok" : ""}">
        <h3>NF <button class="link-btn" data-view-danfe="${invoice.id}" type="button">${esc(invoice.number)}</button></h3>
        <strong>${esc(invoice.client)}</strong>
        <p>${esc(invoice.address || "")} | ${esc(invoice.city || "")} | ${esc(invoice.supplier || "")}</p>
        <p>${check?.done ? `<span class="status entregue">Conferida em ${esc(check.at)}</span>` : `<span class="status em-rota">Pendente de embarque</span>`}</p>
      </article>
    `;
  }).join("") || `<div class="mobile-card">Nenhuma NF de rota de hoje para este motorista.</div>`;
}

function registerBoardingScan(raw) {
  const driverId = currentSession?.role === "motorista" && currentSession.driverId
    ? currentSession.driverId
    : document.querySelector("#mobileDriver").value;
  const code = onlyDigits(raw) || normalizeText(raw || "");
  const feedback = document.querySelector("#boardingFeedback");
  if (!driverId || !code) return;
  const invoices = boardingInvoicesForDriver(driverId);
  const invoice = invoices.find(item => {
    const number = onlyDigits(item.number);
    const key = onlyDigits(item.accessKey || item.key || item.xml?.accessKey || "");
    return number === code || key === code || (code.length >= 6 && number && code.endsWith(number));
  });
  if (!invoice) {
    if (feedback) feedback.innerHTML = `<strong class="negative">NF não encontrada na rota de hoje.</strong> ${esc(raw)}`;
    return;
  }
  state.boardingChecks = state.boardingChecks || {};
  state.boardingChecks[invoice.id] = {
    done: true,
    driverId,
    routeId: invoice.routeId,
    at: new Date().toLocaleString("pt-BR")
  };
  invoice.occurrences = invoice.occurrences || [];
  invoice.occurrences.push({
    type: "Conferência de embarque",
    note: `NF conferida no embarque pelo motorista ${driverLabel(driverOf(driverId))}.`,
    at: new Date().toLocaleString("pt-BR")
  });
  saveState();
  document.querySelector("#boardingScanInput").value = "";
  if (feedback) feedback.innerHTML = `<strong class="positive">OK:</strong> NF ${esc(invoice.number)} conferida no embarque.`;
  renderBoardingConference(driverId);
}

function mobilePickingProgress(invoiceId) {
  state.mobilePickingProgress = state.mobilePickingProgress || {};
  state.mobilePickingProgress[invoiceId] = state.mobilePickingProgress[invoiceId] || {};
  return state.mobilePickingProgress[invoiceId];
}

function openMobilePicking(invoiceId) {
  const invoice = byId(state.invoices, invoiceId);
  if (!invoice) return;
  document.querySelector("#mobilePickingInvoiceId").value = invoice.id;
  document.querySelector("#mobilePickingTitle").textContent = `Conferir produtos da NF ${invoice.number}`;
  document.querySelector("#mobilePickingSubtitle").textContent = `${invoice.client} | ${invoice.supplier} | ${invoice.city}`;
  document.querySelector("#mobilePickingFeedback").textContent = "";
  document.querySelector("#mobilePickingCode").value = "";
  renderMobilePicking();
  document.querySelector("#mobilePickingModal").showModal();
  window.setTimeout(() => document.querySelector("#mobilePickingCode")?.focus(), 80);
}

function renderMobilePicking() {
  const invoiceId = document.querySelector("#mobilePickingInvoiceId")?.value;
  const invoice = byId(state.invoices, invoiceId);
  const target = document.querySelector("#mobilePickingRows");
  if (!target || !invoice) return;
  const progress = mobilePickingProgress(invoice.id);
  const rows = buildPickingRows([invoice], progress);
  target.innerHTML = rows.map(row => {
    const separated = Number(progress[row.key] || 0);
    const diff = separated - row.qty;
    return `
      <article class="collector-card ${diff < 0 ? "missing" : diff > 0 ? "over" : "ok"}">
        <div class="collector-card-head">
          <strong>${esc(row.code)} - ${esc(row.name)}</strong>
          <span>${esc(row.unit || "UN")}</span>
        </div>
        <div class="collector-card-meta">${row.dun14 ? `DUN14 ${esc(row.dun14)} | ` : ""}NF ${esc(invoice.number)}</div>
        <div class="collector-counts">
          <div><span>Total</span><strong>${row.qty.toLocaleString("pt-BR", { maximumFractionDigits: 3 })}</strong></div>
          <div><span>Conferido</span><strong>${separated.toLocaleString("pt-BR", { maximumFractionDigits: 3 })}</strong></div>
          <div><span>Diferença</span><strong class="${diff < 0 ? "negative" : diff > 0 ? "warning" : "positive"}">${diff.toLocaleString("pt-BR", { maximumFractionDigits: 3 })}</strong></div>
        </div>
      </article>
    `;
  }).join("") || `<div class="collector-empty">Esta NF não tem produtos importados para conferência.</div>`;
}

function registerMobilePickingCode(raw) {
  const invoiceId = document.querySelector("#mobilePickingInvoiceId")?.value;
  const invoice = byId(state.invoices, invoiceId);
  const code = normalizeText(raw || "");
  const feedback = document.querySelector("#mobilePickingFeedback");
  if (!invoice || !code) return;
  const progress = mobilePickingProgress(invoice.id);
  const rows = buildPickingRows([invoice], progress);
  const row = rows.find(item => [item.code, item.barcode, item.dun14]
    .map(value => normalizeText(value))
    .filter(Boolean)
    .some(value => value === code || value.includes(code) || code.includes(value)));
  if (!row) {
    if (feedback) feedback.innerHTML = `<strong class="negative">Código não encontrado:</strong> ${esc(raw)}`;
    return;
  }
  progress[row.key] = (Number(progress[row.key]) || 0) + 1;
  invoice.occurrences = invoice.occurrences || [];
  invoice.occurrences.push({
    type: "Conferência no cliente",
    note: `Produto conferido pelo motorista: ${row.code} - ${row.name}`,
    at: new Date().toLocaleString("pt-BR")
  });
  saveState();
  if (feedback) feedback.innerHTML = `<strong class="positive">OK</strong> ${esc(row.code)} - ${esc(row.name)}`;
  document.querySelector("#mobilePickingCode").value = "";
  renderMobilePicking();
}

function stopMobilePickingCamera() {
  if (mobilePickingCameraTimer) {
    window.clearInterval(mobilePickingCameraTimer);
    mobilePickingCameraTimer = null;
  }
  if (mobilePickingCameraStream) {
    mobilePickingCameraStream.getTracks().forEach(track => track.stop());
    mobilePickingCameraStream = null;
  }
  document.querySelector("#mobilePickingVideo")?.classList.add("hidden");
}

async function startMobilePickingCamera() {
  const video = document.querySelector("#mobilePickingVideo");
  const feedback = document.querySelector("#mobilePickingFeedback");
  if (!video) return;
  if (!("BarcodeDetector" in window)) {
    if (feedback) feedback.innerHTML = `<strong class="warning">Câmera sem leitor automático neste navegador.</strong> Use o campo de código ou o coletor.`;
    return;
  }
  try {
    stopMobilePickingCamera();
    const detector = new BarcodeDetector({ formats: ["ean_13", "ean_8", "code_128", "code_39", "itf", "qr_code"] });
    mobilePickingCameraStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
    video.srcObject = mobilePickingCameraStream;
    video.classList.remove("hidden");
    await video.play();
    mobilePickingCameraTimer = window.setInterval(async () => {
      const codes = await detector.detect(video).catch(() => []);
      if (!codes.length) return;
      const value = codes[0].rawValue;
      registerMobilePickingCode(value);
    }, 800);
  } catch (error) {
    if (feedback) feedback.innerHTML = `<strong class="negative">Não consegui abrir a câmera.</strong> Autorize o uso da câmera ou digite o código.`;
  }
}

async function saveDriverExpense(form) {
  const data = Object.fromEntries(new FormData(form));
  const file = form.elements.file.files[0];
  if (!file) {
    showToast("Anexe a foto ou PDF do comprovante.", "warn");
    return;
  }
  const driverId = currentSession?.role === "motorista" && currentSession.driverId
    ? currentSession.driverId
    : document.querySelector("#mobileDriver").value;
  const route = byId(state.routes, data.routeId);
  const driver = driverOf(driverId);
  const linkedInvoice = byId(state.invoices, data.invoiceId);
  if (data.type === "Descarga paga" && !linkedInvoice) {
    showToast("Despesa de descarga precisa ser vinculada a uma NF.", "warn");
    return;
  }
  const proof = {
    id: `expense-${Date.now()}`,
    driverId,
    driverName: driver?.name || "",
    routeId: route?.id || "",
    routeName: route?.name || "",
    supplier: data.supplier === "todos" ? "" : data.supplier,
    invoiceId: linkedInvoice?.id || "",
    invoiceNumber: linkedInvoice?.number || "",
    client: linkedInvoice?.client || "",
    type: data.type,
    amount: Number(data.amount) || 0,
    note: (data.note || "").trim(),
    createdAt: new Date().toLocaleString("pt-BR"),
    file: await fileToStoredAttachment(file, "gasto-motorista")
  };
  state.expenseProofs.push(proof);
  saveState();
  form.reset();
  renderMobile();
  showToast("Comprovante de gasto salvo.");
}

function renderHolidays() {
  document.querySelector("#holidayRows").innerHTML = sortedRows("holidays", state.holidays || []).map(holiday => `
    <tr>
      <td>${displayDate(holiday.date)}</td>
      <td>${esc(holiday.city)}</td>
      <td><strong>${esc(holiday.name)}</strong></td>
      <td>${esc(holiday.type)}</td>
      <td class="row-actions">
        <button class="btn small ghost" data-edit-holiday="${esc(holiday.id)}" type="button">Editar</button>
        <button class="btn small ghost" data-remove-holiday="${esc(holiday.id)}" type="button">Remover</button>
      </td>
    </tr>
  `).join("") || `<tr><td colspan="5">Cadastre feriados municipais conforme a operação.</td></tr>`;
}

function saveHoliday(form) {
  const data = Object.fromEntries(new FormData(form));
  const holiday = {
    id: data.id || `holiday-${Date.now()}`,
    date: data.date,
    city: (data.city || "NACIONAL").toUpperCase().trim(),
    name: (data.name || "Feriado").trim(),
    type: (data.type || "MUNICIPAL").toUpperCase()
  };
  const index = (state.holidays || []).findIndex(item => item.id === holiday.id);
  if (index >= 0) state.holidays[index] = holiday;
  else state.holidays.push(holiday);
  state.holidays = normalizeHolidays(state.holidays);
  saveState();
  renderHolidays();
  updateSortHeaders();
  resetForm(form);
  showToast("Feriado salvo.");
}

function editHoliday(id) {
  const holiday = (state.holidays || []).find(item => item.id === id);
  if (!holiday) return;
  const form = document.querySelector("#holidayForm");
  form.elements.id.value = holiday.id;
  form.elements.date.value = holiday.date;
  form.elements.city.value = holiday.city;
  form.elements.name.value = holiday.name;
  form.elements.type.value = holiday.type;
  form.scrollIntoView({ behavior: "smooth", block: "start" });
}

function occurrenceRows() {
  const supplier = document.querySelector("#occurrenceSupplierFilter")?.value || "todos";
  const status = document.querySelector("#occurrenceStatusFilter")?.value || "todos";
  const protocol = normalizeText(document.querySelector("#occurrenceProtocolFilter")?.value || "");
  const chargeFilter = document.querySelector("#occurrenceChargeFilter")?.value || "todos";
  return state.invoices
    .filter(invoice => issueStatuses.has(invoice.status) || (invoice.occurrences || []).some(item => issueStatuses.has(item.type)))
    .map(invoice => {
      const billing = state.occurrenceBilling[invoice.id] || {};
      return {
        id: invoice.id,
        number: invoice.number,
        supplier: invoice.supplier,
        client: invoice.client,
        city: invoice.city,
        status: invoice.status,
        protocol: billing.protocol || "",
        chargeable: Boolean(billing.chargeable),
        freight: invoice.freight,
        note: (invoice.occurrences || []).slice(-1)[0]?.note || ""
      };
    })
    .filter(row =>
      (supplier === "todos" || row.supplier === supplier)
      && (status === "todos" || row.status === status)
      && (!protocol || normalizeText(row.protocol).includes(protocol))
      && (chargeFilter === "todos" || (chargeFilter === "cobrar" ? row.chargeable : !row.chargeable))
    );
}

function renderOccurrences() {
  const rows = sortedRows("occurrences", occurrenceRows());
  document.querySelector("#occurrenceRows").innerHTML = rows.map(row => `
    <tr>
      <td><button class="link-btn" data-view-danfe="${esc(row.id)}" type="button">${esc(row.number)}</button></td>
      <td>${esc(row.supplier)}</td>
      <td>${esc(row.client)}<br><small class="helper">${esc(row.city)} ${row.note ? `| ${esc(row.note)}` : ""}</small></td>
      <td><span class="status danger">${esc(row.status)}</span></td>
      <td><input data-occurrence-protocol="${esc(row.id)}" value="${esc(row.protocol)}" placeholder="Protocolo"></td>
      <td>${money(row.freight)}</td>
      <td><label class="check-label"><input data-occurrence-charge="${esc(row.id)}" type="checkbox" ${row.chargeable ? "checked" : ""}> Cobrar</label></td>
    </tr>
  `).join("") || `<tr><td colspan="7">Sem ocorrências no filtro atual.</td></tr>`;
  renderExpenseSupplierSummary();
}

function saveOccurrenceBilling(id, patch) {
  state.occurrenceBilling[id] = { ...(state.occurrenceBilling[id] || {}), ...patch };
  saveState();
}

function expenseSupplierRows() {
  const map = {};
  (state.expenseProofs || []).forEach(item => {
    const supplier = item.supplier || "Fornecedor não informado";
    if (!map[supplier]) {
      map[supplier] = { supplier, count: 0, amount: 0, types: {}, latest: [] };
    }
    map[supplier].count++;
    map[supplier].amount += Number(item.amount) || 0;
    map[supplier].types[item.type || "Outros"] = (map[supplier].types[item.type || "Outros"] || 0) + 1;
    map[supplier].latest.push(item);
  });
  return Object.values(map)
    .map(row => ({
      ...row,
      typeSummary: Object.entries(row.types).map(([type, count]) => `${type}: ${count}`).join(" | "),
      latest: row.latest.slice(-4).reverse()
    }))
    .sort((a, b) => b.amount - a.amount);
}

function renderExpenseSupplierSummary() {
  const target = document.querySelector("#expenseSupplierRows");
  if (!target) return;
  const rows = expenseSupplierRows();
  target.innerHTML = rows.map(row => `
    <tr>
      <td><strong>${esc(row.supplier)}</strong></td>
      <td>${row.count}</td>
      <td><strong>${money(row.amount)}</strong></td>
      <td>${esc(row.typeSummary || "Sem tipo")}</td>
      <td>${row.latest.map(item => `
        <div class="expense-line">
          <strong>${esc(item.type || "Outros")}</strong> ${money(item.amount || 0)}
          <span class="helper">${esc(item.routeName || "Sem rota")} | ${esc(item.driverName || "")}${item.invoiceNumber ? ` | NF ${esc(item.invoiceNumber)} - ${esc(item.client || "")}` : ""} | ${esc(item.createdAt || "")}</span>
          ${item.file ? `<a href="${item.file.dataUrl}" target="_blank" rel="noopener">ver foto</a>` : ""}
        </div>
      `).join("")}</td>
    </tr>
  `).join("") || `<tr><td colspan="5">Nenhuma despesa lançada por motorista ainda.</td></tr>`;
}

function activePickingJob() {
  return (state.pickingJobs || []).find(job => job.id === state.activePickingJobId) || null;
}

function pickingJobInvoices(job = activePickingJob()) {
  return (job?.invoiceIds || state.pickingDraft || []).map(id => byId(state.invoices, id)).filter(Boolean);
}

function syncActivePickingMirror(job = activePickingJob()) {
  if (!job) {
    state.pickingDraft = state.pickingDraft || [];
    state.pickingProgress = state.pickingProgress || {};
    return;
  }
  job.invoiceIds = [...new Set(job.invoiceIds || [])];
  job.progress = job.progress || {};
  state.pickingDraft = job.invoiceIds;
  state.pickingProgress = job.progress;
}

function createPickingJob(invoiceIds, sourceLabel = "seleção", suggestedName = "") {
  const uniqueIds = [...new Set(invoiceIds)].filter(id => byId(state.invoices, id));
  if (!uniqueIds.length) {
    showToast("Selecione pelo menos uma NF para gerar o picking.", "warn");
    return null;
  }
  const defaultName = suggestedName || `Picking ${sourceLabel} - ${new Date().toLocaleString("pt-BR")}`;
  const name = prompt("Nome do picking para aparecer no coletor:", defaultName);
  if (name === null) return null;
  const id = `pick-${Date.now()}`;
  const job = {
    id,
    name: (name || defaultName).trim(),
    source: sourceLabel,
    invoiceIds: uniqueIds,
    progress: {},
    status: "Aberto",
    createdAt: new Date().toLocaleString("pt-BR")
  };
  state.pickingJobs = [job, ...(state.pickingJobs || [])];
  state.activePickingJobId = id;
  syncActivePickingMirror(job);
  saveState();
  void saveStateCritical(`Enviando picking "${job.name}" ao coletor`).then(ok => {
    showToast(ok
      ? `Picking "${job.name}" enviado ao coletor.`
      : `Picking "${job.name}" criado, mas ainda não confirmou no Supabase.`, ok ? "success" : "warn");
  });
  return job;
}

function buildPickingRows(invoices, progress = state.pickingProgress || {}) {
  const map = {};
  invoices.forEach(invoice => {
    (invoice.products || []).forEach(product => {
      const key = `${invoice.supplier}|${product.code}|${product.unit}`;
      const catalog = state.products?.[productKey(invoice.supplier, product.code)] || {};
      if (!map[key]) {
        map[key] = {
          key,
          supplier: invoice.supplier,
          code: product.code || "S/COD",
          name: product.name || catalog.name || "S/ DESCRIÇÃO",
          unit: product.unit || "",
          qty: 0,
          separated: 0,
          barcode: catalog.barcode || product.barcode || "",
          dun14: catalog.dun14 || product.dun14 || "",
          nfs: new Set()
        };
      }
      map[key].qty += Number(product.qty) || 0;
      map[key].nfs.add(invoice.number);
    });
  });
  return Object.values(map).map(row => ({
    ...row,
    separated: Number(progress?.[row.key] || 0),
    nfs: [...row.nfs].join(", ")
  }));
}

function renderPicking() {
  const job = activePickingJob();
  syncActivePickingMirror(job);
  const invoices = pickingJobInvoices(job);
  const rows = sortedRows("picking", buildPickingRows(invoices, job?.progress || state.pickingProgress || {}));
  const emptyPickingMessage = job && invoices.length
    ? `Picking "${esc(job.name)}" enviado ao coletor com ${invoices.length} NF(s), mas essas NFs ainda não têm produtos importados.`
    : "Informe NFs para gerar a lista de separação.";
  document.querySelector("#pickingRows").innerHTML = rows.map(row => `
    <tr>
      <td>${esc(row.supplier)}</td>
      <td><strong>${esc(row.code)}</strong></td>
      <td>${esc(row.name)}</td>
      <td>${esc(row.unit)}</td>
      <td>${row.qty.toLocaleString("pt-BR", { maximumFractionDigits: 3 })}</td>
      <td>${esc(row.dun14 || "")}</td>
      <td>${esc(row.nfs)}</td>
    </tr>
  `).join("") || `<tr><td colspan="7">${emptyPickingMessage}</td></tr>`;
  renderCollectorPicking(rows, invoices);
}

function renderCollectorPicking(rows, invoices) {
  const job = activePickingJob();
  const progress = job?.progress || state.pickingProgress || {};
  const meta = document.querySelector("#collectorJobMeta");
  const totals = document.querySelector("#collectorTotals");
  const list = document.querySelector("#collectorRows");
  const jobList = document.querySelector("#collectorJobList");
  const invoiceList = document.querySelector("#collectorInvoiceList");
  if (!meta || !totals || !list) return;
  if (jobList) {
    const jobs = state.pickingJobs || [];
    jobList.innerHTML = jobs.map(item => {
      const itemInvoices = pickingJobInvoices(item);
      const itemRows = buildPickingRows(itemInvoices, item.progress || {});
      const totalQty = itemRows.reduce((sum, row) => sum + row.qty, 0);
      const separatedQty = itemRows.reduce((sum, row) => sum + (Number(item.progress?.[row.key]) || 0), 0);
      return `
        <button class="collector-job-card ${item.id === state.activePickingJobId ? "active" : ""}" data-select-picking-job="${esc(item.id)}" type="button">
          <strong>${esc(item.name)}</strong>
          <span>${itemInvoices.length} NF(s) | ${itemRows.length} produto(s) | ${esc(item.status || "Aberto")}</span>
          <span>Separado: ${separatedQty.toLocaleString("pt-BR", { maximumFractionDigits: 3 })} de ${totalQty.toLocaleString("pt-BR", { maximumFractionDigits: 3 })}</span>
        </button>
      `;
    }).join("") || `<div class="collector-empty">Nenhum picking enviado pelo gerencial.</div>`;
  }
  if (invoiceList) {
    const search = normalizeText(document.querySelector("#collectorInvoiceSearch")?.value || "");
    const visibleInvoices = invoices.filter(invoice => !search || normalizeText(invoice.number).includes(search) || normalizeText(invoice.client).includes(search));
    invoiceList.classList.toggle("open", collectorInvoiceListOpen);
    invoiceList.innerHTML = visibleInvoices.map(invoice => `
      <div class="collector-invoice-item">
        <strong>NF ${esc(invoice.number)}</strong>
        <span>${esc(invoice.supplier)} | ${esc(invoice.client)} | ${esc(invoice.city || "")}</span>
      </div>
    `).join("") || `<div class="collector-empty">Nenhuma NF encontrada neste picking.</div>`;
  }
  const totalQty = rows.reduce((sum, row) => sum + row.qty, 0);
  const separatedQty = rows.reduce((sum, row) => sum + (Number(progress?.[row.key]) || 0), 0);
  const missingQty = Math.max(0, totalQty - separatedQty);
  const onlyMissing = document.querySelector("#collectorOnlyMissing")?.checked !== false;
  const collectorEmptyMessage = job && invoices.length
    ? `Picking recebido com ${invoices.length} NF(s), mas sem produtos. Confira se os XMLs dessas NFs foram importados com itens.`
    : "Nenhum picking selecionado para separar.";
  meta.textContent = job
    ? `${job.name} | ${invoices.length} NF(s) | ${rows.length} produto(s)`
    : "Nenhum picking enviado pelo gerencial";
  totals.innerHTML = `
    <div><span>Total</span><strong>${totalQty.toLocaleString("pt-BR", { maximumFractionDigits: 3 })}</strong></div>
    <div><span>Separado</span><strong>${separatedQty.toLocaleString("pt-BR", { maximumFractionDigits: 3 })}</strong></div>
    <div><span>Falta</span><strong class="${missingQty ? "negative" : "positive"}">${missingQty.toLocaleString("pt-BR", { maximumFractionDigits: 3 })}</strong></div>
  `;
  const visibleRows = onlyMissing ? rows.filter(row => (Number(progress?.[row.key]) || 0) < row.qty) : rows;
  list.innerHTML = visibleRows.map(row => {
    const separated = Number(progress?.[row.key]) || 0;
    const diff = separated - row.qty;
    return `
      <article class="collector-card ${diff < 0 ? "missing" : diff > 0 ? "over" : "ok"}">
        <div class="collector-card-head">
          <strong>${esc(row.code)} - ${esc(row.name)}</strong>
          <span>${esc(row.unit || "UN")}</span>
        </div>
        <div class="collector-card-meta">${esc(row.supplier)} | NF(s) ${esc(row.nfs)}${row.dun14 ? ` | DUN14 ${esc(row.dun14)}` : ""}</div>
        <div class="collector-counts">
          <div><span>Total</span><strong>${row.qty.toLocaleString("pt-BR", { maximumFractionDigits: 3 })}</strong></div>
          <div><span>Separado</span><strong>${separated.toLocaleString("pt-BR", { maximumFractionDigits: 3 })}</strong></div>
          <div><span>Diferença</span><strong class="${diff < 0 ? "negative" : diff > 0 ? "warning" : "positive"}">${diff.toLocaleString("pt-BR", { maximumFractionDigits: 3 })}</strong></div>
        </div>
      </article>
    `;
  }).join("") || `<div class="collector-empty">${collectorEmptyMessage}</div>`;
}

function scanPickingBarcode(raw) {
  const code = normalizeText(raw || "");
  if (!code) return;
  const job = activePickingJob();
  const rows = buildPickingRows(pickingJobInvoices(job), job?.progress || state.pickingProgress || {});
  const row = rows.find(item => [item.code, item.barcode, item.dun14]
    .map(value => normalizeText(value))
    .filter(Boolean)
    .some(value => value.includes(code) || code.includes(value)));
  const feedback = document.querySelector("#collectorScanFeedback");
  if (!row) {
    if (feedback) feedback.innerHTML = `<strong class="negative">Código não encontrado:</strong> ${esc(raw)}`;
    showToast(`Código não encontrado no picking: ${raw}`, "warn");
    return;
  }
  updatePickingProgress(row.key, 1);
  if (feedback) feedback.innerHTML = `<strong class="positive">OK</strong> ${esc(row.code)} - ${esc(row.name)}`;
}

function canUseBarcodeDetector() {
  return "BarcodeDetector" in window;
}

function setCollectorCameraFeedback(message, type = "") {
  const feedback = document.querySelector("#collectorScanFeedback");
  if (!feedback) return;
  feedback.innerHTML = message;
  feedback.classList.toggle("warn", type === "warn");
}

function handleCollectorCameraCode(code) {
  const normalized = onlyDigits(code) || normalizeText(code);
  const now = Date.now();
  if (!normalized) return;
  if (normalized === collectorLastCameraCode && now - collectorLastCameraAt < 1700) return;
  collectorLastCameraCode = normalized;
  collectorLastCameraAt = now;
  scanPickingBarcode(normalized);
}

async function startCollectorCamera() {
  const video = document.querySelector("#collectorCameraVideo");
  const box = document.querySelector("#collectorCameraBox");
  const startButton = document.querySelector("#startCollectorCamera");
  const stopButton = document.querySelector("#stopCollectorCamera");
  if (!video || !box) return;
  if (!navigator.mediaDevices?.getUserMedia) {
    setCollectorCameraFeedback("Este navegador não liberou câmera. Use o botão Ler foto ou digite o código.", "warn");
    return;
  }
  try {
    stopCollectorCamera();
    collectorCameraStream = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: { ideal: "environment" },
        width: { ideal: 1280 },
        height: { ideal: 720 }
      },
      audio: false
    });
    video.srcObject = collectorCameraStream;
    await video.play();
    box.classList.remove("hidden");
    startButton?.classList.add("hidden");
    stopButton?.classList.remove("hidden");
    setCollectorCameraFeedback(canUseBarcodeDetector()
      ? "Aponte a câmera para o código de barras do produto."
      : "Câmera aberta. Este navegador não tem leitor nativo; use Ler foto ou digite o código.", canUseBarcodeDetector() ? "" : "warn");
    if (canUseBarcodeDetector()) runCollectorCameraLoop(video);
  } catch (error) {
    setCollectorCameraFeedback("Não consegui abrir a câmera. No celular, use HTTPS e permita acesso à câmera.", "warn");
    console.warn("Falha ao abrir câmera do coletor", error);
  }
}

function stopCollectorCamera() {
  if (collectorCameraTimer) {
    clearTimeout(collectorCameraTimer);
    collectorCameraTimer = null;
  }
  if (collectorCameraStream) {
    collectorCameraStream.getTracks().forEach(track => track.stop());
    collectorCameraStream = null;
  }
  const video = document.querySelector("#collectorCameraVideo");
  if (video) video.srcObject = null;
  document.querySelector("#collectorCameraBox")?.classList.add("hidden");
  document.querySelector("#startCollectorCamera")?.classList.remove("hidden");
  document.querySelector("#stopCollectorCamera")?.classList.add("hidden");
}

async function runCollectorCameraLoop(video) {
  if (!collectorCameraStream || !video?.videoWidth) {
    collectorCameraTimer = setTimeout(() => runCollectorCameraLoop(video), 250);
    return;
  }
  try {
    const detector = new BarcodeDetector({
      formats: ["ean_13", "ean_8", "code_128", "code_39", "itf", "qr_code"]
    });
    const codes = await detector.detect(video);
    if (codes?.length) handleCollectorCameraCode(codes[0].rawValue || "");
  } catch (error) {
    setCollectorCameraFeedback("Leitor nativo indisponível neste aparelho. Use Ler foto ou digite o código.", "warn");
    console.warn("Falha no BarcodeDetector", error);
    return;
  }
  collectorCameraTimer = setTimeout(() => runCollectorCameraLoop(video), 350);
}

async function readCollectorBarcodeImage(file) {
  if (!file) return;
  setCollectorCameraFeedback("Lendo foto do código de barras...");
  try {
    if (canUseBarcodeDetector() && "createImageBitmap" in window) {
      const bitmap = await createImageBitmap(file);
      const detector = new BarcodeDetector({
        formats: ["ean_13", "ean_8", "code_128", "code_39", "itf", "qr_code"]
      });
      const codes = await detector.detect(bitmap);
      if (codes?.length) {
        handleCollectorCameraCode(codes[0].rawValue || "");
        return;
      }
    }
    if (!window.Tesseract) {
      setCollectorCameraFeedback("Não encontrei o código na foto. Digite o código ou tente aproximar mais a câmera.", "warn");
      return;
    }
    const result = await Tesseract.recognize(file, "eng", { logger: () => {} });
    const text = result?.data?.text || "";
    const match = text.match(/\d{6,14}/g)?.sort((a, b) => b.length - a.length)[0];
    if (match) handleCollectorCameraCode(match);
    else setCollectorCameraFeedback("Não encontrei números de código de barras na foto. Tente outra foto mais próxima.", "warn");
  } catch (error) {
    setCollectorCameraFeedback("Não consegui ler a foto. Digite o código ou tente novamente.", "warn");
    console.warn("Falha ao ler foto do código", error);
  }
}

function updatePickingProgress(key, delta) {
  const job = activePickingJob();
  if (job) {
    job.progress = job.progress || {};
    job.progress[key] = Math.max(0, (Number(job.progress[key]) || 0) + delta);
    state.pickingProgress = job.progress;
  } else {
    state.pickingProgress = state.pickingProgress || {};
    state.pickingProgress[key] = Math.max(0, (Number(state.pickingProgress[key]) || 0) + delta);
  }
  saveState();
  renderPicking();
  document.querySelector("#collectorBarcodeInput")?.focus();
}

function finishCollectorPicking() {
  const job = activePickingJob();
  const progress = job?.progress || state.pickingProgress || {};
  const rows = buildPickingRows(pickingJobInvoices(job), progress);
  const missing = rows.filter(row => (Number(progress?.[row.key]) || 0) < row.qty);
  const over = rows.filter(row => (Number(progress?.[row.key]) || 0) > row.qty);
  const message = [
    `Picking finalizado.`,
    `Produtos ok: ${rows.length - missing.length - over.length}`,
    `Com falta: ${missing.length}`,
    `Com sobra: ${over.length}`
  ].join(" ");
  if (job) job.status = missing.length || over.length ? "Concluído com divergência" : "Concluído";
  saveState();
  void saveStateCritical("Finalizando picking no Supabase");
  showToast(message, missing.length || over.length ? "warn" : "success");
  alert(`${message}\n\n${missing.slice(0, 12).map(row => `${row.code} - ${row.name}: falta ${(row.qty - (Number(progress?.[row.key]) || 0)).toLocaleString("pt-BR")}`).join("\n") || "Sem faltas."}`);
  renderPicking();
}

function handlePickingForm(form) {
  const tokens = routeTokens(new FormData(form).get("invoiceNumbers"));
  const ids = [];
  const missing = [];
  tokens.forEach(token => {
    const invoice = routeCandidates(token)[0];
    if (invoice) ids.push(invoice.id);
    else missing.push(token);
  });
  const job = createPickingJob(ids, "NFs digitadas");
  if (!job) return;
  saveState();
  renderPicking();
  updateSortHeaders();
  if (missing.length) showToast(`Picking gerado, mas não encontrei: ${missing.join(", ")}`, "warn");
  else showToast(`Picking "${job.name}" gerado para ${job.invoiceIds.length} NF(s).`);
}

function generatePickingFromInvoiceIds(ids, sourceLabel = "seleção") {
  const uniqueIds = [...new Set(ids)].filter(id => byId(state.invoices, id));
  if (!uniqueIds.length) {
    showToast("Selecione pelo menos uma NF para gerar o picking.", "warn");
    return;
  }
  const suggestedName = sourceLabel.startsWith("ordem ")
    ? `Picking OC ${sourceLabel.replace("ordem ", "")}`
    : `Picking ${sourceLabel}`;
  const job = createPickingJob(uniqueIds, sourceLabel, suggestedName);
  if (!job) return;
  saveState();
  setView("picking");
  const form = document.querySelector("#pickingForm");
  if (form) {
    form.elements.invoiceNumbers.value = job.invoiceIds.map(id => byId(state.invoices, id)?.number).filter(Boolean).join("\n");
    form.scrollIntoView({ behavior: "smooth", block: "start" });
  }
  renderPicking();
  updateSortHeaders();
  showToast(`Picking "${job.name}" gerado para ${job.invoiceIds.length} NF(s).`);
}

function generatePickingFromCargoOrder(cargoOrder) {
  const normalizedOrder = (cargoOrder || "").trim() || "Ordem não informada";
  const ids = state.invoices
    .filter(invoice => ((invoice.cargoOrder || "").trim() || "Ordem não informada") === normalizedOrder)
    .map(invoice => invoice.id);
  generatePickingFromInvoiceIds(ids, `ordem ${normalizedOrder}`);
}

function buildBillingOrderGroups(invoices) {
  const map = {};
  invoices.forEach(invoice => {
    const cargoOrder = (invoice.cargoOrder || "").trim() || "Ordem não informada";
    const supplier = invoice.supplier || "S/INFO";
    const key = `${supplier}||${cargoOrder}`;
    if (!map[key]) map[key] = { id: key, supplier, cargoOrder, invoices: [] };
    map[key].invoices.push(invoice);
  });
  return Object.values(map).map(group => ({
    ...group,
    ...cargoOrderStats(group.invoices),
    weight: group.invoices.reduce((sum, invoice) => sum + invoice.weight, 0),
    goodsValue: group.invoices.reduce((sum, invoice) => sum + invoice.goodsValue, 0)
  })).sort((a, b) => a.supplier.localeCompare(b.supplier, "pt-BR") || a.cargoOrder.localeCompare(b.cargoOrder, "pt-BR", { numeric: true }));
}

function billingCandidateGroups() {
  const supplier = document.querySelector("#invoiceBillingSupplier")?.value || "todos";
  const order = normalizeText(document.querySelector("#invoiceBillingOrder")?.value || "");
  const invoices = state.invoices.filter(invoice =>
    (supplier === "todos" || invoice.supplier === supplier)
    && (!order || normalizeText(invoice.cargoOrder || "Ordem não informada").includes(order))
  );
  return buildBillingOrderGroups(invoices);
}

function billingRegionRows(group) {
  return ["JF", "INT"].map(region => {
    const invoices = group.invoices.filter(invoice => (invoice.region || determineRegion(invoice.city)) === region);
    return {
      region,
      label: region === "JF" ? "Juiz de Fora" : "Demais cidades",
      invoices,
      nfs: invoices.length,
      weight: invoices.reduce((sum, invoice) => sum + invoice.weight, 0),
      goodsValue: invoices.reduce((sum, invoice) => sum + invoice.goodsValue, 0),
      revenue: invoices.reduce((sum, invoice) => sum + invoice.freight, 0),
      canhoto: invoices.filter(invoice => invoice.canhoto).length
    };
  }).filter(row => row.nfs > 0);
}

function billingTotalsForInvoices(invoices) {
  return {
    nfs: invoices.length,
    weight: invoices.reduce((sum, invoice) => sum + invoice.weight, 0),
    goodsValue: invoices.reduce((sum, invoice) => sum + invoice.goodsValue, 0),
    revenue: invoices.reduce((sum, invoice) => sum + invoice.freight, 0),
    canhoto: invoices.filter(invoice => invoice.canhoto).length
  };
}

function billingRowsByMode(byOrder, mode) {
  if (mode === "consolidated") {
    const invoices = byOrder.flatMap(group => group.invoices);
    return ["JF", "INT"].map(region => {
      const regionInvoices = invoices.filter(invoice => (invoice.region || determineRegion(invoice.city)) === region);
      return {
        cargoOrder: "OCs consolidadas",
        supplier: [...new Set(regionInvoices.map(invoice => invoice.supplier).filter(Boolean))].join(", ") || "S/INFO",
        region,
        label: region === "JF" ? "Juiz de Fora" : "Demais cidades",
        invoices: regionInvoices,
        ...billingTotalsForInvoices(regionInvoices)
      };
    }).filter(row => row.nfs > 0);
  }

  return byOrder.flatMap(group => billingRegionRows(group).map(row => ({
    ...row,
    cargoOrder: group.cargoOrder,
    supplier: group.supplier
  })));
}

function billingInvoiceSections(byOrder, mode) {
  if (mode === "consolidated") {
    const invoices = byOrder.flatMap(group => group.invoices);
    return ["JF", "INT"].map(region => {
      const regionInvoices = invoices.filter(invoice => (invoice.region || determineRegion(invoice.city)) === region);
      return {
        title: region === "JF" ? "NFs - Juiz de Fora" : "NFs - Demais cidades",
        invoices: regionInvoices
      };
    }).filter(section => section.invoices.length);
  }
  return byOrder.flatMap(group => billingRegionRows(group).map(row => ({
    title: `${group.cargoOrder} - ${row.label}`,
    invoices: row.invoices
  })));
}

function selectedBillingGroups(candidateGroups) {
  if (!selectedBillingOrders.size) return candidateGroups;
  return candidateGroups.filter(group => selectedBillingOrders.has(group.id));
}

function renderBillingOrderSelection(candidateGroups) {
  const box = document.querySelector("#billingOrderSelection");
  if (!box) return;
  const visibleSelection = candidateGroups.filter(group => selectedBillingOrders.has(group.id));
  const lockedSupplier = [...new Set(visibleSelection.map(group => group.supplier))][0] || "";
  box.innerHTML = `
    <div class="billing-selection-head">
      <strong>Selecione uma ou mais ordens de carga</strong>
      <span>${visibleSelection.length ? `${visibleSelection.length} ordem(ns) selecionada(s) de ${esc(lockedSupplier)}` : "Sem seleção: a pré-fatura considera as ordens filtradas abaixo."}</span>
    </div>
    <div class="table-wrap compact-table">
      <table>
        <thead><tr><th></th><th>Ordem de carga</th><th>Fornecedor</th><th>NFs</th><th>Peso</th><th>Mercadoria</th><th>Frete</th><th>JF / demais</th></tr></thead>
        <tbody>${candidateGroups.map(group => {
          const disabled = lockedSupplier && group.supplier !== lockedSupplier;
          const split = billingRegionRows(group).map(row => `${row.label}: ${row.nfs}`).join(" | ");
          return `<tr>
            <td><input type="checkbox" data-billing-order="${esc(group.id)}" ${selectedBillingOrders.has(group.id) ? "checked" : ""} ${disabled ? "disabled" : ""}></td>
            <td><button class="link-btn" data-select-cargo-order="${esc(group.cargoOrder)}" type="button">${esc(group.cargoOrder)}</button></td>
            <td>${esc(group.supplier)}</td>
            <td>${group.nfs}</td>
            <td>${kg(group.weight)}</td>
            <td>${money(group.goodsValue)}</td>
            <td>${money(group.revenue)}</td>
            <td>${esc(split || "Sem divisão")}</td>
          </tr>`;
        }).join("") || `<tr><td colspan="8">Sem ordens de carga no filtro atual.</td></tr>`}</tbody>
      </table>
    </div>
  `;
}

function renderBillingPreview() {
  const company = document.querySelector("#billingCompany")?.value || "TPK Transportes";
  const mode = document.querySelector("#billingMode")?.value || "separated";
  const candidateGroups = billingCandidateGroups();
  renderBillingOrderSelection(candidateGroups);
  const byOrder = selectedBillingGroups(candidateGroups);
  const invoices = byOrder.flatMap(group => group.invoices);
  const totalsBilling = totals(invoices);
  const summaryRows = billingRowsByMode(byOrder, mode);
  lastBillingHtml = buildBillingHtml({ company, invoices, byOrder, totalsBilling, mode });
  document.querySelector("#billingPreview").innerHTML = `
    <div class="kpi-grid">
      <div class="kpi"><span>NFs</span><strong>${invoices.length}</strong></div>
      <div class="kpi"><span>Valor carga</span><strong>${money(invoices.reduce((sum, invoice) => sum + invoice.goodsValue, 0))}</strong></div>
      <div class="kpi"><span>Peso</span><strong>${kg(totalsBilling.weight)}</strong></div>
      <div class="kpi"><span>Clientes</span><strong>${new Set(invoices.map(invoice => clientRouteKey(invoice))).size}</strong></div>
      <div class="kpi"><span>Frete</span><strong>${money(totalsBilling.revenue)}</strong></div>
    </div>
    <div class="table-wrap">
      <table>
        <thead><tr><th>Ordem de carga</th><th>Região</th><th>Fornecedor</th><th>NFs</th><th>Peso</th><th>Mercadoria</th><th>Frete</th><th>Canhotos</th></tr></thead>
        <tbody>${summaryRows.map(row => `<tr><td>${row.cargoOrder === "OCs consolidadas" ? esc(row.cargoOrder) : `<button class="link-btn" data-select-cargo-order="${esc(row.cargoOrder)}" type="button">${esc(row.cargoOrder)}</button>`}</td><td>${esc(row.label)}</td><td>${esc(row.supplier)}</td><td>${row.nfs}</td><td>${kg(row.weight)}</td><td>${money(row.goodsValue)}</td><td>${money(row.revenue)}</td><td>${row.canhoto}/${row.nfs}</td></tr>`).join("") || `<tr><td colspan="8">Sem dados para pré-fatura.</td></tr>`}</tbody>
      </table>
    </div>
    <div class="helper">Formato atual: ${mode === "consolidated" ? "OCs consolidadas, separadas por Juiz de Fora e demais cidades" : "separada por ordem de carga e por região"}. Use Imprimir ou Baixar HTML para enviar/salvar.</div>
  `;
}

function buildBillingHtml({ company, invoices, byOrder, totalsBilling, mode }) {
  const summaryRows = billingRowsByMode(byOrder, mode || "separated");
  const invoiceSections = billingInvoiceSections(byOrder, mode || "separated");
  const issueRows = occurrenceRows()
    .filter(row => row.chargeable && invoices.some(invoice => invoice.id === row.id))
    .map(row => `<tr><td>${esc(row.number)}</td><td>${esc(row.supplier)}</td><td>${esc(row.client)}</td><td>${esc(row.status)}</td><td>${esc(row.protocol || "")}</td><td>${money(row.freight)}</td></tr>`)
    .join("");
  return `<!doctype html>
<html lang="pt-br">
<head>
<meta charset="utf-8">
<title>TPKLOG - Pré-fatura</title>
<style>
  body{font-family:Arial,sans-serif;color:#111827;margin:28px}
  h1{font-size:22px;margin:0 0 4px}
  .muted{color:#64748b;font-size:12px}
  .kpis{display:grid;grid-template-columns:repeat(5,1fr);gap:8px;margin:18px 0}
  .kpi{border:1px solid #cbd5e1;border-radius:6px;padding:10px}
  .kpi span{display:block;font-size:10px;text-transform:uppercase;color:#64748b;font-weight:bold}
  .kpi strong{font-size:16px}
  table{width:100%;border-collapse:collapse;margin-top:14px}
  th,td{border:1px solid #cbd5e1;padding:8px;font-size:11px;text-align:left}
  th{background:#e2e8f0;text-transform:uppercase}
  @page{size:A4;margin:12mm}
</style>
</head>
<body>
<h1>TPKLOG - Pré-fatura de frete</h1>
<div class="muted">Empresa faturadora: ${esc(company)} | Gerado em ${new Date().toLocaleString("pt-BR")}</div>
<div class="kpis">
  <div class="kpi"><span>NFs</span><strong>${invoices.length}</strong></div>
  <div class="kpi"><span>Valor carga</span><strong>${money(invoices.reduce((sum, invoice) => sum + invoice.goodsValue, 0))}</strong></div>
  <div class="kpi"><span>Peso</span><strong>${kg(totalsBilling.weight)}</strong></div>
  <div class="kpi"><span>Clientes</span><strong>${new Set(invoices.map(invoice => clientRouteKey(invoice))).size}</strong></div>
  <div class="kpi"><span>Frete</span><strong>${money(totalsBilling.revenue)}</strong></div>
</div>
<h2>${mode === "consolidated" ? "Resumo consolidado por região" : "Resumo por ordem de carga e região"}</h2>
<table><thead><tr><th>Ordem de carga</th><th>Região</th><th>Fornecedor</th><th>NFs</th><th>Peso</th><th>Mercadoria</th><th>Frete</th><th>Canhotos</th></tr></thead>
<tbody>${summaryRows.map(row => `<tr><td>${esc(row.cargoOrder)}</td><td>${esc(row.label)}</td><td>${esc(row.supplier)}</td><td>${row.nfs}</td><td>${kg(row.weight)}</td><td>${money(row.goodsValue)}</td><td>${money(row.revenue)}</td><td>${row.canhoto}/${row.nfs}</td></tr>`).join("")}</tbody></table>
<h2>Notas fiscais</h2>
${invoiceSections.map(section => `<h3>${esc(section.title)}</h3><table><thead><tr><th>NF</th><th>Ordem de carga</th><th>Fornecedor</th><th>Cliente</th><th>Cidade</th><th>Peso</th><th>Valor carga</th><th>Frete</th><th>Status</th></tr></thead>
<tbody>${section.invoices.map(invoice => `<tr><td>${esc(invoice.number)}</td><td>${esc(invoice.cargoOrder || "Ordem não informada")}</td><td>${esc(invoice.supplier)}</td><td>${esc(invoice.client)}</td><td>${esc(invoice.city)}</td><td>${kg(invoice.weight)}</td><td>${money(invoice.goodsValue)}</td><td>${money(invoice.freight)}</td><td>${esc(invoice.status)}</td></tr>`).join("")}</tbody></table>`).join("")}
${issueRows ? `<h2>Ocorrências cobradas</h2><table><thead><tr><th>NF</th><th>Fornecedor</th><th>Cliente</th><th>Ocorrência</th><th>Protocolo</th><th>Valor</th></tr></thead><tbody>${issueRows}</tbody></table>` : ""}
</body></html>`;
}

function generateBillingPreview() {
  renderBillingPreview();
  document.querySelector("#billingPreview").scrollIntoView({ behavior: "smooth", block: "start" });
  showToast("Pré-fatura gerada. Agora você pode imprimir, baixar ou usar como base para emissão fiscal.");
}

function printBillingPreview() {
  renderBillingPreview();
  if (!lastBillingHtml) return;
  const win = window.open("", "_blank");
  if (!win) {
    showToast("O navegador bloqueou a janela de impressão. Libere pop-ups para imprimir a pré-fatura.", "warn");
    return;
  }
  win.document.write(lastBillingHtml);
  win.document.close();
  win.focus();
  win.print();
}

function downloadBillingHtml() {
  renderBillingPreview();
  if (!lastBillingHtml) return;
  const blob = new Blob([lastBillingHtml], { type: "text/html;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `TPKLOG-pre-fatura-${new Date().toISOString().slice(0, 10)}.html`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 500);
  showToast("Pré-fatura baixada em HTML.");
}

function buildServiceInvoicePayload() {
  renderBillingPreview();
  const company = document.querySelector("#billingCompany")?.value || "TPK Transportes";
  const mode = document.querySelector("#billingMode")?.value || "separated";
  const candidateGroups = billingCandidateGroups();
  const byOrder = selectedBillingGroups(candidateGroups);
  const invoices = byOrder.flatMap(group => group.invoices);
  const summaryRows = billingRowsByMode(byOrder, mode);
  const freightTotal = invoices.reduce((sum, invoice) => sum + invoice.freight, 0);
  const serviceType = document.querySelector("#billingServiceType")?.value || "transporte_municipal";
  const serviceDescription = document.querySelector("#billingServiceDescription")?.value?.trim()
    || `Frete de distribuição referente a ${byOrder.length} ordem(ns) de carga`;
  const issRate = parsePtNumber(document.querySelector("#billingIssRate")?.value);
  const manualIssValue = parsePtNumber(document.querySelector("#billingIssValue")?.value);
  const issValue = manualIssValue || (freightTotal * issRate / 100);
  return {
    requestedAt: new Date().toISOString(),
    company,
    mode,
    service: {
      type: serviceType,
      description: serviceDescription,
      issRate,
      issValue
    },
    totals: {
      nfs: invoices.length,
      weight: invoices.reduce((sum, invoice) => sum + invoice.weight, 0),
      goodsValue: invoices.reduce((sum, invoice) => sum + invoice.goodsValue, 0),
      freight: freightTotal,
      issRate,
      issValue,
      serviceTotal: freightTotal,
      clients: new Set(invoices.map(invoice => clientRouteKey(invoice))).size
    },
    orders: byOrder.map(group => ({
      supplier: group.supplier,
      cargoOrder: group.cargoOrder,
      nfs: group.invoices.length,
      weight: group.invoices.reduce((sum, invoice) => sum + invoice.weight, 0),
      goodsValue: group.invoices.reduce((sum, invoice) => sum + invoice.goodsValue, 0),
      freight: group.invoices.reduce((sum, invoice) => sum + invoice.freight, 0)
    })),
    summaryRows,
    invoices: invoices.map(invoice => ({
      id: invoice.id,
      number: invoice.number,
      supplier: invoice.supplier,
      cargoOrder: invoice.cargoOrder || "Ordem não informada",
      client: invoice.client,
      city: invoice.city,
      district: invoice.district || "",
      region: invoice.region || determineRegion(invoice.city),
      issuedAt: invoice.issuedAt || invoice.createdAt || "",
      weight: invoice.weight,
      goodsValue: invoice.goodsValue,
      freight: invoice.freight,
      status: invoice.status,
      canhoto: Boolean(invoice.canhoto)
    })),
    previewHtml: lastBillingHtml
  };
}

function renderFiscalStatus(result, payload, type = "success") {
  const panel = document.querySelector("#fiscalStatusPanel");
  if (!panel) return;
  const missing = Array.isArray(result.missing) ? result.missing : [];
  const certs = Array.isArray(result.certificateFiles) ? result.certificateFiles : [];
  const status = result.status || (type === "error" ? "erro" : "rascunho recebido");
  panel.className = `fiscal-status-panel ${type}`;
  panel.innerHTML = `
    <div>
      <strong>${type === "error" ? "Falha no envio fiscal" : "Retorno do backend fiscal"}</strong>
      <span>${esc(result.message || "Rascunho fiscal processado.")}</span>
    </div>
    <div class="fiscal-status-grid">
      <div><span>Status</span><b>${esc(status)}</b></div>
      <div><span>NFs</span><b>${payload?.totals?.nfs ?? "-"}</b></div>
      <div><span>Frete</span><b>${payload ? money(payload.totals.freight) : "-"}</b></div>
      <div><span>ISS</span><b>${payload ? money(payload.service?.issValue || 0) : "-"}</b></div>
      <div><span>Serviço</span><b>${esc(payload?.service?.type || "-")}</b></div>
      <div><span>Pedido</span><b>${esc(result.requestId || "não informado")}</b></div>
    </div>
    ${missing.length ? `<p><strong>Pendências:</strong> ${esc(missing.join(", "))}</p>` : ""}
    ${certs.length ? `<p><strong>Certificado encontrado:</strong> ${esc(certs.join(", "))}</p>` : ""}
  `;
  panel.classList.remove("hidden");
}

async function emitServiceInvoiceDraft() {
  const payload = buildServiceInvoicePayload();
  if (!payload.invoices.length) {
    showToast("Selecione pelo menos uma ordem de carga para preparar a emissão.", "warn");
    return;
  }
  const button = document.querySelector("#emitServiceInvoiceDraft");
  if (button) {
    button.disabled = true;
    button.textContent = "Enviando...";
  }
  renderFiscalStatus({ message: "Enviando rascunho fiscal para o backend seguro...", status: "enviando" }, payload, "pending");
  try {
    showToast("Enviando rascunho fiscal para o backend seguro...");
    const response = await fetch(SUPABASE_NFSE_FUNCTION, {
      method: "POST",
      headers: supabaseHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify(payload)
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || result.message || await response.text());
    const statusType = String(result.status || "").includes("pending") ? "warning" : "success";
    renderFiscalStatus(result, payload, statusType);
    showToast(`Backend fiscal respondeu: ${result.status || "rascunho recebido"}.`);
    alert([
      "Backend fiscal conectado com sucesso.",
      "",
      `Status: ${result.status || "rascunho recebido"}`,
      `NFs: ${payload.totals.nfs}`,
      `Frete: ${money(payload.totals.freight)}`,
      "",
      result.message || "A função recebeu a pré-fatura. A emissão real depende dos dados fiscais e integração NFS-e/CT-e."
    ].join("\n"));
  } catch (error) {
    console.warn("Falha na Edge Function fiscal", error);
    renderFiscalStatus({ message: error.message, status: "erro de comunicação" }, payload, "error");
    showToast("Não consegui chamar a Edge Function fiscal. Publique a função emitir-nfse no Supabase.", "warn");
    alert([
      "Ainda não consegui falar com o backend fiscal.",
      "",
      "Confira se a Edge Function emitir-nfse foi publicada no Supabase e se os secrets foram criados.",
      "",
      `Detalhe: ${error.message}`
    ].join("\n"));
  } finally {
    if (button) {
      button.disabled = false;
      button.textContent = "Emitir NF serviço";
    }
  }
}

function renderSidebar() {
  const t = totals(state.invoices);
  document.querySelector("#sideToday").textContent = `${t.inRoute} NFs em rota`;
  document.querySelector("#sideIssues").textContent = `${t.issues} ocorrências abertas`;
}

function render() {
  renderSidebar();
  renderKpis();
  renderBars();
  renderFinance();
  renderOperational();
  renderVehiclePerformance();
  renderControlTower();
  renderInvoices();
  renderRoutes();
  renderDriverCards();
  renderVehicleCards();
  renderProducts();
  renderCargoOrders();
  renderFreightRules();
  renderRouteCostRules();
  renderXmlRules();
  renderHolidays();
  renderOccurrences();
  renderPicking();
  renderBillingPreview();
  renderMobile();
  updateSortHeaders();
}

function openStatusModal(id, selectedStatus) {
  const invoice = byId(state.invoices, id);
  const modal = document.querySelector("#statusModal");
  modal.querySelector("#statusNfHint").textContent = `NF ${invoice.number} - ${invoice.client}`;
  modal.querySelector("[name='nfId']").value = id;
  modal.querySelector("[name='type']").value = selectedStatus || invoice.status;
  modal.querySelector("[name='note']").value = "";
  modal.querySelector("[name='newInvoiceNumber']").value = invoice.newInvoiceNumber || "";
  modal.querySelector("[name='canhoto']").value = "";
  modal.querySelector("[name='partialReturnProof']").value = "";
  modal.querySelector("[name='statusPhotos']").value = "";
  syncStatusNoteRequirement();
  modal.showModal();
}

function syncStatusNoteRequirement() {
  const noteWrap = document.querySelector("#statusNoteWrap");
  const note = document.querySelector("#statusForm [name='note']");
  const selectedStatus = document.querySelector("#statusTypeSelect").value;
  const newInvoiceWrap = document.querySelector("#statusNewInvoiceWrap");
  noteWrap.classList.remove("hidden");
  note.required = false;
  newInvoiceWrap.classList.toggle("hidden", !["NF refaturada", "Refaturamento"].includes(selectedStatus));
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

function readFileAsText(file) {
  if (file.text) return file.text();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsText(file, "utf-8");
  });
}

async function attachCanhoto(id, file, source = "manual") {
  const invoice = byId(state.invoices, id);
  if (!invoice) return false;
  const snapshot = deliverySnapshot(invoice);
  await setInvoiceAttachment(invoice, "canhoto", file, source);
  try {
    saveState();
  } catch (error) {
    restoreDeliverySnapshot(invoice, snapshot);
    try {
      saveState();
    } catch {
      // A tentativa de restaurar o estado antigo pode falhar se o navegador já estava sem espaço.
    }
    alert("O arquivo é grande demais para esta versão inicial no navegador. Na versão com banco de dados, ele será salvo no servidor.");
    return false;
  }
  showToast(`Canhoto anexado à NF ${invoice.number}. Status atual: ${invoice.status}.`);
  render();
  return true;
}

async function attachPartialReturnProof(id, file, source = "manual") {
  const invoice = byId(state.invoices, id);
  if (!invoice) return false;
  const snapshot = deliverySnapshot(invoice);
  await setInvoiceAttachment(invoice, "partialReturnProof", file, source);
  try {
    saveState();
  } catch (error) {
    restoreDeliverySnapshot(invoice, snapshot);
    try {
      saveState();
    } catch {
      // A tentativa de restaurar o estado antigo pode falhar se o navegador já estava sem espaço.
    }
    alert("O arquivo é grande demais para esta versão inicial no navegador. Na versão com banco de dados, ele será salvo no servidor.");
    return false;
  }
  showToast(`NF parcial anexada à NF ${invoice.number}. Status atual: ${invoice.status}.`);
  render();
  return true;
}

function currentInvoiceForClipboardCanhoto() {
  const statusModal = document.querySelector("#statusModal");
  if (statusModal?.open) return document.querySelector("#statusForm [name='nfId']")?.value || "";
  const danfeModal = document.querySelector("#danfeModal");
  if (danfeModal?.open) return danfeModal.dataset.invoiceId || "";
  return "";
}

async function attachClipboardCanhoto(event) {
  const items = [...(event.clipboardData?.items || [])];
  const imageItem = items.find(item => item.type.startsWith("image/"));
  if (!imageItem) return;
  const invoiceId = currentInvoiceForClipboardCanhoto();
  if (!invoiceId) {
    showToast("Abra a NF ou a tela de status antes de colar o print do canhoto.", "warn");
    return;
  }
  event.preventDefault();
  const pasted = imageItem.getAsFile();
  if (!pasted) return;
  const extension = (pasted.type.split("/")[1] || "png").replace("jpeg", "jpg");
  const file = new File([pasted], `canhoto-colado-${Date.now()}.${extension}`, { type: pasted.type || "image/png" });
  await attachCanhoto(invoiceId, file, "clipboard");
}

async function registerStatus(form) {
  const data = Object.fromEntries(new FormData(form));
  const invoice = byId(state.invoices, data.nfId);
  if (!invoice) return false;
  const note = (data.note || "").trim();
  const canhotoFile = form.elements.canhoto.files[0];
  const partialReturnProofFile = form.elements.partialReturnProof.files[0];
  const statusPhotoFiles = [...(form.elements.statusPhotos?.files || [])];
  const snapshot = deliverySnapshot(invoice);
  const previousRoute = routeOf(invoice);
  invoice.lastRouteId = invoice.routeId || invoice.lastRouteId || "";
  invoice.lastDriverId = invoice.driverId || invoice.lastDriverId || "";
  invoice.lastVehicleId = invoice.vehicleId || invoice.lastVehicleId || "";

  invoice.status = data.type;
  invoice.statusMode = "manual";
  if (["NF refaturada", "Refaturamento"].includes(data.type)) {
    invoice.newInvoiceNumber = (data.newInvoiceNumber || "").trim();
  }
  invoice.occurrences.push({
    type: data.type,
    note: [note || "Sem observação.", invoice.newInvoiceNumber ? `Nova NF: ${invoice.newInvoiceNumber}` : ""].filter(Boolean).join(" | "),
    at: new Date().toLocaleString("pt-BR")
  });

  const attachmentLabels = [];
  if (canhotoFile) {
    invoice.canhoto = await fileToStoredAttachment(canhotoFile, "status");
    attachmentLabels.push("Canhoto");
  }
  if (partialReturnProofFile) {
    invoice.partialReturnProof = await fileToStoredAttachment(partialReturnProofFile, "status");
    attachmentLabels.push("NF parcial");
  }
  if (statusPhotoFiles.length) {
    invoice.statusPhotos = invoice.statusPhotos || [];
    const photos = [];
    for (const file of statusPhotoFiles) {
      photos.push(await fileToStoredAttachment(file, "foto-status"));
    }
    invoice.statusPhotos.push(...photos);
    attachmentLabels.push(`${photos.length} foto(s)`);
  }
  if (attachmentLabels.length) {
    applyAttachmentStatus(invoice, `${attachmentLabels.join(" e ")} anexado no status`);
  }

  if (rerouteAfterStatus.has(data.type) && invoice.routeId) {
    invoice.routeId = "";
    invoice.driverId = "";
    invoice.vehicleId = "";
    invoice.occurrences.push({
      type: "Retornou para roteirização",
      note: `Saiu da rota ${previousRoute?.name || "sem rota"} por status ${data.type}.`,
      at: new Date().toLocaleString("pt-BR")
    });
  }

  try {
    saveState();
  } catch (error) {
    restoreDeliverySnapshot(invoice, snapshot);
    try {
      saveState();
    } catch {
      // A tentativa de restaurar o estado antigo pode falhar se o navegador já estava sem espaço.
    }
    alert("Não consegui salvar o arquivo no navegador porque ele parece grande demais. Salve um arquivo menor ou deixe para a versão com banco de dados.");
    return false;
  }
  render();
  return true;
}

function addInvoice(form) {
  const data = Object.fromEntries(new FormData(form));
  const driver = data.driver === "todos" ? "" : data.driver;
  const vehicle = state.vehicles.find(item => item.driverId === driver);
  const route = state.routes.find(item => item.driverId === driver && item.date === "2026-05-20");
  const weight = Number(data.weight);
  const goodsValue = Number(data.goodsValue);
  state.invoices.push({
    id: `n${Date.now()}`,
    number: data.number,
    month: "2026-05",
    supplier: data.supplier.toUpperCase(),
    client: data.client,
    city: data.city,
    region: data.region,
    weight,
    goodsValue,
    freight: calcFreight(data.supplier, data.region, weight, goodsValue),
    cargoOrder: (data.cargoOrder || "").trim(),
    insertedAt: new Date().toLocaleString("pt-BR"),
    status: route ? "Aguardando rota" : "Recebida",
    routeId: route?.id || "",
    driverId: driver,
    vehicleId: vehicle?.id || "",
    occurrences: [],
    canhoto: null,
    partialReturnProof: null,
    xml: null,
    products: []
  });
  saveState();
  refreshFilters();
  render();
}

async function importXmlFiles(form) {
  const fileInput = [...form.elements.xmlFiles.files];
  const folderInput = [...form.elements.xmlFolder.files];
  const fileMap = new Map();
  [...fileInput, ...folderInput, ...pendingXmlFolderFiles]
    .filter(file => file.name.toLowerCase().endsWith(".xml"))
    .forEach(file => {
      const key = `${file.webkitRelativePath || file.name}|${file.size}|${file.lastModified}`;
      fileMap.set(key, file);
    });
  const files = [...fileMap.values()];
  const importOptions = {
    manualCargoOrder: (form.elements.manualCargoOrder?.value || "").trim(),
    missingCargoOrderAction: form.elements.missingCargoOrderAction?.value || "manual"
  };
  const resultBox = document.querySelector("#xmlImportResult");
  if (!files.length) {
    resultBox.textContent = "Selecione arquivos XML de NF-e.";
    return false;
  }

  resultBox.textContent = `Importando ${files.length} XML(s)... aguarde.`;
  const results = [];
  let imported = 0;
  let errors = 0;
  importInvoiceLookup = buildInvoiceLookup();
  try {
    for (const [index, file] of files.entries()) {
      try {
        const xmlText = await readFileAsText(file);
        const invoice = parseNfeXml(xmlText, file.name, importOptions);
        upsertInvoiceFromXml(invoice);
        if (results.length < MAX_IMPORT_DETAIL_ROWS) results.push(`NF ${invoice.number} - ${invoice.supplier}: importada.`);
        imported++;
      } catch (error) {
        if (results.length < MAX_IMPORT_DETAIL_ROWS) results.push(`${file.name}: não consegui importar (${error.message}).`);
        errors++;
      }
      if ((index + 1) % 25 === 0 || index === files.length - 1) {
        resultBox.textContent = `Importando XMLs... ${index + 1}/${files.length} processado(s).`;
        await new Promise(resolve => setTimeout(resolve, 0));
      }
    }
  } finally {
    importInvoiceLookup = null;
  }

  saveState();
  pendingXmlFolderFiles = [];
  updateXmlFolderSelectionInfo();
  refreshFilters();
  render();
  const hiddenDetails = files.length > results.length ? `<br>${esc(`... ${files.length - results.length} item(ns) não exibidos para manter a tela leve.`)}` : "";
  resultBox.innerHTML = [`Importação concluída: ${imported} XML(s) importado(s), ${errors} erro(s).`, ...results].map(esc).join("<br>") + hiddenDetails;
  return { imported, errors, total: files.length, details: results };
}

async function importSpreadsheetFiles(form) {
  const files = [...form.elements.sheetFiles.files];
  const defaultCargoOrder = (form.elements.defaultCargoOrder?.value || "").trim();
  const resultBox = document.querySelector("#spreadsheetImportResult");
  if (!files.length) {
    resultBox.textContent = "Selecione uma planilha Excel ou CSV.";
    return false;
  }
  if (!window.XLSX && files.some(file => !file.name.toLowerCase().endsWith(".csv"))) {
    resultBox.textContent = "A biblioteca de leitura Excel não carregou. Se estiver sem internet, salve a planilha como CSV e importe novamente.";
    return false;
  }

  const details = [];
  let imported = 0;
  let errors = 0;
  importInvoiceLookup = buildInvoiceLookup();
  try {
    for (const file of files) {
      try {
        const rows = await spreadsheetRows(file);
        rows.forEach((row) => {
          const invoice = parseSpreadsheetInvoice(row, file.name, defaultCargoOrder);
          if (!invoice) return;
          upsertInvoiceFromSpreadsheet(invoice);
          imported++;
          if (details.length < MAX_IMPORT_DETAIL_ROWS) details.push(`NF ${invoice.number} - ${invoice.supplier}: importada.`);
        });
      } catch (error) {
        if (details.length < MAX_IMPORT_DETAIL_ROWS) details.push(`${file.name}: não consegui importar (${error.message}).`);
        errors++;
      }
    }
  } finally {
    importInvoiceLookup = null;
  }

  saveState();
  refreshFilters();
  render();
  resultBox.innerHTML = [`Importação concluída: ${imported} NF(s) importada(s), ${errors} erro(s).`, ...details].map(esc).join("<br>");
  return { imported, errors, details };
}

async function spreadsheetRows(file) {
  if (file.name.toLowerCase().endsWith(".csv")) {
    return csvRows(await file.text());
  }
  const buffer = await file.arrayBuffer();
  const workbook = XLSX.read(buffer, { type: "array", cellDates: false });
  const sheet = workbook.Sheets[workbook.SheetNames[0]];
  return XLSX.utils.sheet_to_json(sheet, { defval: "" });
}

function csvRows(text) {
  const lines = text.split(/\r?\n/).filter(line => line.trim());
  if (!lines.length) return [];
  const separator = lines[0].includes(";") ? ";" : ",";
  const headers = lines.shift().split(separator).map(item => item.trim());
  return lines.map(line => {
    const cols = line.split(separator);
    return headers.reduce((row, header, index) => {
      row[header] = cols[index] || "";
      return row;
    }, {});
  });
}

function normalizedHeaderKey(value) {
  return normalizeText(value).replace(/[^A-Z0-9]/g, "");
}

function sheetField(row, names) {
  const wanted = names.map(normalizedHeaderKey);
  const key = Object.keys(row).find(header => wanted.includes(normalizedHeaderKey(header)));
  return key ? row[key] : "";
}

function numberFromAny(value) {
  if (typeof value === "number") return value;
  const text = (value || "").toString().replace("R$", "").replace(/\s/g, "").trim();
  if (!text) return 0;
  const normalized = text.includes(",") && text.includes(".")
    ? text.replace(/\./g, "").replace(",", ".")
    : text.replace(",", ".");
  return Number(normalized) || 0;
}

function spreadsheetDate(value) {
  if (!value) return "";
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === "number" && value > 20000 && value < 80000) {
    const date = new Date(Date.UTC(1899, 11, 30));
    date.setUTCDate(date.getUTCDate() + Math.floor(value));
    return date.toISOString().slice(0, 10);
  }
  return dateKeyFromAny(value);
}

function lastSixDigits(value) {
  const digits = onlyDigits(value);
  return digits.length > 6 ? digits.slice(-6) : digits;
}

function parseSpreadsheetInvoice(row, fileName, defaultCargoOrder = "") {
  const orderNumber = sheetField(row, ["Numero do Pedido", "Número do Pedido", "NUMERO DO PEDIDO", "Pedido"]);
  const nfRaw = sheetField(row, ["Nota Fiscal", "NF", "NFe", "Número NF"]);
  const number = onlyDigits(nfRaw) || lastSixDigits(orderNumber);
  if (!number) return null;

  const supplierRaw = sheetField(row, ["BU / Cliente Colog", "BU Cliente Colog", "Cliente Colog", "BU", "Fornecedor"]);
  const supplier = simplifySupplier(supplierRaw || "DANONE");
  const city = (sheetField(row, ["Cidade", "Município", "Municipio"]) || "S/INFO").toString().trim().toUpperCase();
  const weight = numberFromAny(sheetField(row, ["Peso", "Peso Bruto", "PESO"]));
  const goodsValue = numberFromAny(sheetField(row, [
    "Preco Liq.",
    "Preço Liq.",
    "Preco Liquido",
    "Preço Líquido",
    "Preco Bruto",
    "Valor",
    "VALOR",
    "Valor NF",
    "VALOR NF",
    "Valor da NF",
    "Valor Nota",
    "Valor Nota Fiscal",
    "Valor da Mercadoria",
    "Valor Total",
    "Total NF",
    "Total Nota",
    "Vlr NF",
    "VLR NF",
    "VL NF",
    "VL. NF",
    "V. NF",
    "Valor Mercadoria",
    "VALOR MERCADORIA",
    "Vlr Mercadoria",
    "VLR MERCADORIA",
    "Mercadoria"
  ]));
  const cargoOrder = (sheetField(row, ["Id da Rota", "Shipment", "Ordem de Carga", "OC", "CG"]) || defaultCargoOrder || "").toString().trim();
  const inserted = new Date().toLocaleString("pt-BR");
  const issuedAt = spreadsheetDate(sheetField(row, ["Data Pedido", "Data de Coleta", "Data de Entrega", "Data"]));
  const invoice = {
    id: `sheet-${supplier}-${number}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    number,
    month: (issuedAt || new Date().toISOString().slice(0, 10)).slice(0, 7),
    supplier,
    supplierName: supplierRaw || supplier,
    supplierCnpj: "",
    client: (sheetField(row, ["Cliente", "Razão Social", "Razao Social", "Destinatário", "Destinatario"]) || "S/INFO").toString().trim(),
    clientCnpj: onlyDigits(sheetField(row, ["CNPJ", "CNPJ Cliente", "Documento"])),
    clientPhone: "",
    clientEmail: "",
    clientCode: sheetField(row, ["Codigo SAP", "Código SAP", "Código Cliente", "Codigo Cliente"]) || "",
    city,
    district: (sheetField(row, ["Bairro"]) || "").toString().trim().toUpperCase(),
    address: (sheetField(row, ["Endereço", "Endereco", "Logradouro"]) || "").toString().trim(),
    uf: sheetField(row, ["Estado", "UF"]) || "",
    region: determineRegion(city),
    weight,
    goodsValue,
    freight: calcFreight(supplier, determineRegion(city), weight, goodsValue),
    seller: sheetField(row, ["Vendedor"]) || "",
    cargoOrder,
    orderNumber: orderNumber?.toString() || "",
    notes: `Importado da planilha ${fileName}`,
    status: "Recebida",
    routeId: "",
    driverId: "",
    vehicleId: "",
    occurrences: [{ type: "Planilha importada", note: fileName, at: inserted }],
    canhoto: null,
    partialReturnProof: null,
    xml: null,
    accessKey: "",
    serie: "",
    issuedAt,
    insertedAt: inserted,
    products: []
  };
  return invoice;
}

function invoiceLookupKeys(invoice) {
  const keys = [];
  if (invoice.accessKey) keys.push(`access:${invoice.accessKey}`);
  if (invoice.number && invoice.supplier) keys.push(`nf:${normalizeText(invoice.supplier)}|${invoice.number}`);
  return keys;
}

function buildInvoiceLookup() {
  const lookup = new Map();
  state.invoices.forEach(invoice => {
    invoiceLookupKeys(invoice).forEach(key => lookup.set(key, invoice));
  });
  return lookup;
}

function findExistingInvoice(invoice) {
  if (importInvoiceLookup) {
    for (const key of invoiceLookupKeys(invoice)) {
      const found = importInvoiceLookup.get(key);
      if (found) return found;
    }
    return null;
  }
  return state.invoices.find(item =>
    (invoice.accessKey && item.accessKey === invoice.accessKey)
    || (item.number === invoice.number && item.supplier === invoice.supplier)
  );
}

function rememberInvoiceInLookup(invoice) {
  if (!importInvoiceLookup) return;
  invoiceLookupKeys(invoice).forEach(key => importInvoiceLookup.set(key, invoice));
}

function upsertInvoiceFromSpreadsheet(invoice) {
  const existing = findExistingInvoice(invoice);
  if (!existing) {
    state.invoices.push(invoice);
    rememberInvoiceInLookup(invoice);
    return;
  }
  const mergedWeight = invoice.weight || existing.weight || 0;
  const mergedGoodsValue = invoice.goodsValue || existing.goodsValue || 0;
  Object.assign(existing, {
    ...invoice,
    id: existing.id,
    weight: mergedWeight,
    goodsValue: mergedGoodsValue,
    freight: calcFreight(invoice.supplier || existing.supplier, determineRegion(invoice.city || existing.city), mergedWeight, mergedGoodsValue),
    status: existing.status || invoice.status,
    routeId: existing.routeId || "",
    driverId: existing.driverId || "",
    vehicleId: existing.vehicleId || "",
    canhoto: existing.canhoto || null,
    partialReturnProof: existing.partialReturnProof || null,
    insertedAt: existing.insertedAt || invoice.insertedAt,
    occurrences: [...(existing.occurrences || []), ...invoice.occurrences]
  });
}

function parseNfeXml(xmlText, fileName, importOptions = {}) {
  const doc = new DOMParser().parseFromString(xmlText, "application/xml");
  const parserError = firstByLocal(doc, "parsererror");
  if (parserError) throw new Error("XML inválido");

  const infNFe = firstByLocal(doc, "infNFe");
  if (!infNFe) throw new Error("infNFe não encontrado");

  const ide = firstByLocal(infNFe, "ide");
  const emit = firstByLocal(infNFe, "emit") || firstByLocal(doc, "emit");
  const dest = firstByLocal(infNFe, "dest") || firstByLocal(doc, "dest");
  const enderDest = firstByLocal(dest, "enderDest");
  const total = firstByLocal(infNFe, "ICMSTot") || firstByLocal(doc, "ICMSTot");
  const infAdic = firstByLocal(infNFe, "infAdic");
  const volNodes = byLocal(infNFe, "vol");

  const number = xmlValue(ide, "nNF") || xmlValue(doc, "nNF");
  const serie = xmlValue(ide, "serie") || xmlValue(doc, "serie");
  const issuedAt = xmlValue(ide, "dhEmi") || xmlValue(ide, "dEmi") || xmlValue(doc, "dhEmi") || xmlValue(doc, "dEmi");

  const supplierName = xmlValue(emit, "xNome");
  const supplier = simplifySupplier(supplierName);
  const client = xmlValue(dest, "xNome") || "S/INFO";
  const city = xmlValue(enderDest, "xMun") || "S/INFO";
  const notes = xmlValue(infAdic, "infCpl") || xmlValue(infNFe, "infCpl") || xmlValue(doc, "infCpl");
  const noteData = parseInvoiceNotes(notes, supplier, importOptions);
  const region = determineRegion(city);
  const weight = volNodes.reduce((sum, vol) => sum + xmlNumber(xmlValue(vol, "pesoB") || xmlValue(vol, "pesoL")), 0);
  const goodsValue = xmlNumber(xmlValue(total, "vNF") || xmlValue(total, "vProd"));
  const accessKey = xmlValue(doc, "chNFe") || (infNFe.getAttribute("Id") || "").replace(/^NFe/, "");
  const products = byLocal(doc, "det").map(det => {
    const prod = byLocal(det, "prod")[0];
    const qty = xmlNumber(xmlValue(prod, "qCom"));
    const value = xmlNumber(xmlValue(prod, "vProd"));
    const unitValue = xmlNumber(xmlValue(prod, "vUnCom")) || (qty ? value / qty : 0);
    return {
      code: xmlValue(prod, "cProd"),
      name: xmlValue(prod, "xProd"),
      qty,
      unit: xmlValue(prod, "uCom"),
      unitValue,
      barcode: xmlValue(prod, "cEAN") || xmlValue(prod, "cEANTrib"),
      value
    };
  });

  return {
    id: `xml-${accessKey || number || Date.now()}`,
    number,
    month: issuedAt ? issuedAt.slice(0, 7) : "",
    supplier,
    supplierName,
    supplierCnpj: xmlValue(emit, "CNPJ"),
    client,
    clientCnpj: xmlValue(dest, "CNPJ") || xmlValue(dest, "CPF"),
    clientPhone: normalizePhone(xmlDirectValue(enderDest, "fone") || xmlValue(enderDest, "fone") || xmlDirectValue(dest, "fone") || xmlValue(dest, "fone")),
    clientEmail: xmlDirectValue(dest, "email") || xmlValue(dest, "email"),
    clientCode: noteData.clientCode,
    city,
    district: xmlValue(enderDest, "xBairro"),
    address: `${xmlValue(enderDest, "xLgr")} ${xmlValue(enderDest, "nro")}`.trim(),
    uf: xmlValue(enderDest, "UF"),
    region,
    weight,
    goodsValue,
    freight: calcFreight(supplier, region, weight, goodsValue),
    seller: noteData.seller,
    cargoOrder: noteData.cargoOrder,
    orderNumber: noteData.orderNumber,
    notes,
    status: "Recebida",
    routeId: "",
    driverId: "",
    vehicleId: "",
    occurrences: [{ type: "XML importado", note: fileName, at: new Date().toLocaleString("pt-BR") }],
    canhoto: null,
    partialReturnProof: null,
    xml: {
      name: fileName,
      text: xmlText.length <= 80000 ? xmlText : "",
      importedAt: new Date().toLocaleString("pt-BR")
    },
    accessKey,
    serie,
    issuedAt,
    insertedAt: new Date().toLocaleString("pt-BR"),
    products
  };
}

function upsertInvoiceFromXml(invoice) {
  const existing = findExistingInvoice(invoice);
  if (!existing) {
    state.invoices.push(invoice);
    rememberInvoiceInLookup(invoice);
    syncProductsFromInvoice(invoice);
    return;
  }
  Object.assign(existing, {
    ...invoice,
    id: existing.id,
    status: existing.status || invoice.status,
    routeId: existing.routeId || "",
    driverId: existing.driverId || "",
    vehicleId: existing.vehicleId || "",
    insertedAt: existing.insertedAt || invoice.insertedAt,
    canhoto: existing.canhoto || invoice.canhoto,
    partialReturnProof: existing.partialReturnProof || invoice.partialReturnProof,
    statusMode: existing.statusMode || invoice.statusMode || "",
    occurrences: [...(existing.occurrences || []), ...invoice.occurrences]
  });
  rememberInvoiceInLookup(existing);
  syncProductsFromInvoice(existing);
}

function syncProductsFromInvoice(invoice) {
  (invoice.products || []).forEach(product => upsertProductFromXml(invoice, product));
}

function productKey(supplier, code) {
  return `${normalizeText(supplier || "S/INFO")}|${(code || "S/COD").toString().trim()}`;
}

function upsertProductFromXml(invoice, item) {
  const key = productKey(invoice.supplier, item.code);
  const products = state.products || {};
  const existing = products[key] || {
    id: key,
    supplier: invoice.supplier,
    supplierName: invoice.supplierName || invoice.supplier,
    code: item.code || "S/COD",
    name: item.name || "S/ DESCRIÇÃO",
    unit: item.unit || "",
    barcode: item.barcode || "",
    dun14: item.dun14 || "",
    pickingAddress: "",
    totalQty: 0,
    totalValue: 0,
    lastUnitValue: item.unitValue || 0,
    lastValue: item.value || 0,
    invoiceCount: 0,
    invoiceKeys: [],
    userEdited: false
  };

  const invoiceKey = invoice.accessKey || `${invoice.supplier}|${invoice.number}`;
  if (!existing.invoiceKeys.includes(invoiceKey)) {
    existing.invoiceKeys.push(invoiceKey);
    existing.totalQty += item.qty || 0;
    existing.totalValue += item.value || 0;
    existing.invoiceCount = existing.invoiceKeys.length;
  }

  if (!existing.userEdited) {
    existing.name = item.name || existing.name;
    existing.unit = item.unit || existing.unit;
  }
  existing.supplierName = invoice.supplierName || existing.supplierName;
  existing.barcode = existing.barcode || item.barcode || "";
  existing.dun14 = existing.dun14 || item.dun14 || "";
  existing.lastUnitValue = item.unitValue || existing.lastUnitValue || 0;
  existing.lastValue = item.value || existing.lastValue || 0;
  existing.updatedAt = new Date().toLocaleString("pt-BR");
  products[key] = existing;
  state.products = products;
}

function openProductEditor(id) {
  const product = state.products[id];
  if (!product) return;
  const form = document.querySelector("#productForm");
  form.elements.id.value = product.id;
  form.elements.supplier.value = product.supplier || "";
  form.elements.code.value = product.code || "";
  form.elements.name.value = product.name || "";
  form.elements.unit.value = product.unit || "";
  form.elements.lastUnitValue.value = product.lastUnitValue || 0;
  form.elements.lastValue.value = product.lastValue || 0;
  form.elements.barcode.value = product.barcode || "";
  form.elements.dun14.value = product.dun14 || "";
  form.elements.pickingAddress.value = product.pickingAddress || "";
  document.querySelector("#productModal").showModal();
}

function saveProduct(form) {
  const data = Object.fromEntries(new FormData(form));
  const current = state.products[data.id];
  if (!current) return;
  const newKey = productKey(data.supplier, data.code);
  const updated = {
    ...current,
    id: newKey,
    supplier: data.supplier,
    code: data.code,
    name: data.name,
    unit: data.unit,
    lastUnitValue: Number(data.lastUnitValue) || 0,
    lastValue: Number(data.lastValue) || 0,
    barcode: data.barcode,
    dun14: data.dun14,
    pickingAddress: data.pickingAddress,
    userEdited: true,
    updatedAt: new Date().toLocaleString("pt-BR")
  };
  if (newKey !== data.id) delete state.products[data.id];
  state.products[newKey] = updated;
  saveState();
  renderProducts();
  updateSortHeaders();
  showToast(`Produto ${updated.code} atualizado.`, "success");
}

function byLocal(root, localName) {
  if (!root) return [];
  return [...root.getElementsByTagName("*")].filter(node => node.localName === localName);
}

function firstByLocal(root, localName) {
  return byLocal(root, localName)[0] || null;
}

function directByLocal(root, localName) {
  if (!root?.children) return null;
  return [...root.children].find(node => node.localName === localName) || null;
}

function xmlValue(root, localName) {
  const node = firstByLocal(root, localName);
  return (node?.textContent || "").trim();
}

function xmlDirectValue(root, localName) {
  const node = directByLocal(root, localName);
  return (node?.textContent || "").trim();
}

function xmlNumber(value) {
  return Number((value || "0").toString().replace(",", ".")) || 0;
}

function parseInvoiceNotes(notes, supplier = "", importOptions = {}) {
  const text = notes || "";
  const normalized = text.replace(/\s+/g, " ").trim();
  const ruleOrderNumber = extractXmlRuleValue(normalized, supplier, "orderNumber");
  const orderNumber = ruleOrderNumber || extractNoteValue(normalized, [
    /(?:PEDIDO|PED\.?)\s*:?\s*([A-Z0-9.-]+)/i
  ]);
  const ruleCargoOrder = extractXmlRuleValue(normalized, supplier, "cargoOrder");
  let cargoOrder = ruleCargoOrder || extractNoteValue(normalized, [
    /(?:NroCarga|NRO\s*CARGA|CG|OC|ORDEM\s+DE\s+CARGA)\s*\.?\s*:?\s*([A-Z0-9.-]+)/i
  ]);
  const missingCargoAction = importOptions.missingCargoOrderAction || xmlMissingActionForField(supplier, "cargoOrder");
  if (!cargoOrder && missingCargoAction === "manual" && importOptions.manualCargoOrder) {
    cargoOrder = importOptions.manualCargoOrder;
  }
  if (!cargoOrder && ["manual", "unknown"].includes(missingCargoAction)) {
    cargoOrder = "Ordem não informada";
  }
  return {
    seller: extractXmlRuleValue(normalized, supplier, "seller") || extractNoteValue(normalized, [
      /(?:VEND\.?|VENDEDOR)\s*:?\s*([A-ZÀ-Ú0-9 .'-]+?)(?=\s{2,}| \*\*\*| PEDIDO| OC| CG| PAG| BOLETO|$)/i
    ]),
    cargoOrder,
    orderNumber,
    clientCode: extractXmlRuleValue(normalized, supplier, "clientCode") || ""
  };
}

function extractNoteValue(text, patterns) {
  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (match?.[1]) return match[1].trim().replace(/\s+\*+.*$/, "");
  }
  return "";
}

function matchingXmlRules(supplier, field) {
  const supplierKey = normalizeText(supplier || "");
  return normalizeXmlRules(activeXmlRules)
    .filter(rule => rule.active && rule.field === field)
    .filter(rule => {
      const ruleSupplier = normalizeText(rule.supplier || "TODOS");
      return ruleSupplier === "TODOS"
        || ruleSupplier === supplierKey
        || supplierKey.includes(ruleSupplier)
        || ruleSupplier.includes(supplierKey);
    })
    .sort((a, b) => xmlRuleScore(b, supplierKey) - xmlRuleScore(a, supplierKey));
}

function xmlRuleScore(rule, supplierKey) {
  const ruleSupplier = normalizeText(rule.supplier || "TODOS");
  if (ruleSupplier === "TODOS") return 0;
  return ruleSupplier === supplierKey ? 20 : 10;
}

function xmlMissingActionForField(supplier, field) {
  return matchingXmlRules(supplier, field)[0]?.missingAction || (field === "cargoOrder" ? "unknown" : "ignore");
}

function extractXmlRuleValue(text, supplier, field) {
  const cleanText = (text || "").replace(/\s+/g, " ").trim();
  if (!cleanText) return "";
  for (const rule of matchingXmlRules(supplier, field)) {
    if (rule.mode === "manual") continue;
    if (rule.mode === "regex" && rule.fallbackRegex) {
      try {
        const match = cleanText.match(new RegExp(rule.fallbackRegex, "i"));
        if (match?.[1]) return cleanExtractedXmlValue(match[1], field);
      } catch {
        continue;
      }
    }
    if (rule.mode === "afterMarker" && rule.marker) {
      const value = extractAfterMarker(cleanText, rule.marker, field);
      if (value) return value;
    }
  }
  return "";
}

function extractAfterMarker(text, marker, field) {
  const index = text.toLocaleUpperCase("pt-BR").indexOf(marker.toLocaleUpperCase("pt-BR"));
  if (index < 0) return "";
  const tail = text.slice(index + marker.length);
  return cleanExtractedXmlValue(tail, field);
}

function cleanExtractedXmlValue(value, field) {
  let clean = (value || "").replace(/^[:.\-\s]+/, "").trim();
  if (field === "seller") {
    clean = clean.split(/\s+(?:PEDIDO|PED\.?|OC|CG|NROCARGA|NRO\s*CARGA|PAG|BOLETO|COD|CODIGO)\b/i)[0];
    return clean.replace(/[;|,]+$/g, "").trim();
  }
  return (clean.match(/[A-ZÀ-Ú0-9.-]+/i)?.[0] || "").replace(/[;,.]+$/g, "").trim();
}

function normalizePhone(value) {
  const digits = (value || "").toString().replace(/\D/g, "");
  if (!digits) return "";
  if (digits.length === 10) return `(${digits.slice(0, 2)}) ${digits.slice(2, 6)}-${digits.slice(6)}`;
  if (digits.length === 11) return `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7)}`;
  return value.toString().trim();
}

function openDanfe(id) {
  const invoice = byId(state.invoices, id);
  if (!invoice) return;
  document.querySelector("#danfeModal").dataset.invoiceId = id;
  document.querySelector("#danfeTitle").textContent = `DANFE NF ${invoice.number}`;
  document.querySelector("#danfeMeta").textContent = `${invoice.supplierName || invoice.supplier} | Chave ${invoice.accessKey || "não importada"}`;
  document.querySelector("#danfePreview").innerHTML = renderDanfe(invoice);
  const gps = document.querySelector("#danfeGps");
  if (invoice.address || invoice.city) {
    gps.href = mapUrl(invoice);
    gps.classList.remove("hidden");
  } else {
    gps.removeAttribute("href");
    gps.classList.add("hidden");
  }
  const download = document.querySelector("#downloadXml");
  if (invoice.xml?.text) {
    download.href = `data:application/xml;charset=utf-8,${encodeURIComponent(invoice.xml.text)}`;
    download.download = invoice.xml.name || `NF-${invoice.number}.xml`;
    download.classList.remove("hidden");
  } else {
    download.removeAttribute("href");
    download.classList.add("hidden");
  }
  document.querySelector("#danfeModal").showModal();
}

function invoiceTimeline(invoice) {
  const items = [];
  if (invoice.issuedAt) {
    items.push({ type: "Emissão da NF", note: invoice.supplierName || invoice.supplier, at: invoice.issuedAt });
  }
  (invoice.occurrences || []).forEach(item => {
    items.push({ type: item.type || "Ocorrência", note: item.note || "", at: item.at || "" });
  });
  if (invoice.canhoto) {
    items.push({ type: "Canhoto anexado", note: invoice.canhoto.name || "Arquivo anexado", at: invoice.canhoto.attachedAt || "" });
  }
  if (invoice.partialReturnProof) {
    items.push({ type: "NF de devolução parcial anexada", note: invoice.partialReturnProof.name || "Arquivo anexado", at: invoice.partialReturnProof.attachedAt || "" });
  }
  return items
    .map((item, index) => ({ ...item, index, date: parseTimelineDate(item.at) }))
    .sort((a, b) => {
      if (a.date && b.date) return a.date - b.date;
      if (a.date) return -1;
      if (b.date) return 1;
      return a.index - b.index;
    });
}

function renderDocumentActions(invoice) {
  const canhoto = invoiceDocument(invoice, "canhoto");
  const partial = invoiceDocument(invoice, "partialReturnProof");
  const photos = Array.isArray(invoice.statusPhotos) ? invoice.statusPhotos : [];
  return `
    <div class="document-actions">
      ${canhoto ? `<button class="file-chip" data-view-canhoto="${esc(invoice.id)}" type="button">Ver canhoto</button>` : `<span class="document-pill empty-doc">Sem canhoto</span>`}
      ${partial ? `<button class="file-chip warn" data-view-partial-proof="${esc(invoice.id)}" type="button">Ver NF parcial</button>` : `<span class="document-pill empty-doc">Sem NF parcial</span>`}
      ${photos.map((photo, index) => `<a class="file-chip" href="${attachmentUrl(photo)}" target="_blank" rel="noopener">Foto ${index + 1}</a>`).join("")}
    </div>
  `;
}

function renderInvoiceOperationalSummary(invoice) {
  const route = routeOf(invoice);
  const driver = driverOf(invoice.driverId || route?.driverId);
  const vehicle = vehicleOf(invoice.vehicleId || route?.vehicleId);
  const deliveryHours = invoiceDeliveryHours(invoice);
  const timeline = invoiceTimeline(invoice);
  return `
    <div class="danfe-operational">
      <div class="danfe-operational-head">
        <div>
          <span>Status atual</span>
          <strong><button class="status status-btn ${statusClass(invoice.status)}" data-open-status="${esc(invoice.id)}" type="button">${esc(invoice.status)}</button></strong>
          ${invoice.newInvoiceNumber ? `<small>Nova NF: ${esc(invoice.newInvoiceNumber)}</small>` : ""}
        </div>
        <div>
          <span>Tempo até entrega</span>
          <strong>${formatDurationHours(deliveryHours)}</strong>
        </div>
        <div>
          <span>Rota / motorista</span>
          <strong>${esc(route?.name || "Sem rota")} ${driver ? `| ${esc(driver.name)}` : ""}</strong>
          <small>${vehicle ? esc(vehicle.plate) : "Sem placa"}</small>
        </div>
        <div>
          <span>Comprovantes</span>
          ${renderDocumentActions(invoice)}
        </div>
      </div>
      <div class="timeline">
        ${timeline.map(item => `
          <div class="timeline-item">
            <span>${esc(formatDate(item.at) || item.at || "Sem data")}</span>
            <strong>${esc(item.type)}</strong>
            <small>${esc(item.note || "")}</small>
          </div>
        `).join("") || `<div class="timeline-item"><strong>Sem ocorrências registradas.</strong></div>`}
      </div>
    </div>
  `;
}

function renderDanfe(invoice) {
  const clientContact = [invoice.clientPhone, invoice.clientEmail].filter(Boolean).join(" | ") || "Sem telefone no XML";
  return `
    <div class="danfe">
      ${renderInvoiceOperationalSummary(invoice)}
      <div class="danfe-title">
        <div>
          <h3>${esc(invoice.supplierName || invoice.supplier)}</h3>
          <div>${esc(invoice.supplierCnpj || "")}</div>
          <div>Documento Auxiliar da Nota Fiscal Eletrônica</div>
        </div>
        <div class="danfe-box">
          <span>NF-e</span>
          <strong>Nº ${esc(invoice.number)} Série ${esc(invoice.serie || "1")}</strong>
          <strong>${money(invoice.goodsValue)}</strong>
        </div>
      </div>
      <div class="danfe-box">
        <span>Chave de acesso</span>
        <strong>${esc(invoice.accessKey || "XML não importado")}</strong>
      </div>
      <div class="danfe-grid">
        <div class="danfe-box"><span>Destinatário</span><strong>${esc(invoice.client)}</strong><div>${esc(invoice.clientCnpj || "")}</div><div>${esc(clientContact)}</div></div>
        <div class="danfe-box"><span>Emissão</span><strong>${esc(formatDate(invoice.issuedAt))}</strong></div>
        <div class="danfe-box"><span>Endereço</span><strong>${esc(invoice.address || "")}</strong><div>${esc(invoice.district || "")} - ${esc(invoice.city)} / ${esc(invoice.uf || "")}</div></div>
        <div class="danfe-box"><span>Peso / Frete TPKLOG</span><strong>${kg(invoice.weight)} | ${money(invoice.freight)}</strong></div>
        <div class="danfe-box"><span>Vendedor</span><strong>${esc(invoice.seller || "Não informado")}</strong></div>
        <div class="danfe-box"><span>Ordem de carga / Pedido</span><strong><button class="link-btn" data-select-cargo-order="${esc((invoice.cargoOrder || "").trim() || "Ordem não informada")}" type="button">${esc(invoice.cargoOrder || "Ordem não informada")}</button> | Pedido ${esc(invoice.orderNumber || "não informado")}</strong><div>Código do cliente: ${esc(invoice.clientCode || "não informado")}</div></div>
      </div>
      <div class="table-wrap">
        <table class="danfe-products">
          <thead><tr><th>Cód.</th><th>Produto</th><th>Qtd.</th><th>Un.</th><th>Valor unit.</th><th>Valor total</th></tr></thead>
          <tbody>
            ${(invoice.products || []).map(product => `
              <tr>
                <td>${esc(product.code)}</td>
                <td>${esc(product.name)}</td>
                <td>${product.qty.toLocaleString("pt-BR", { maximumFractionDigits: 3 })}</td>
                <td>${esc(product.unit)}</td>
                <td>${money(productUnitValue(product))}</td>
                <td>${money(product.value)}</td>
              </tr>
            `).join("") || `<tr><td colspan="6">Produtos disponíveis após importação do XML.</td></tr>`}
          </tbody>
        </table>
      </div>
      ${invoice.notes ? `<div class="danfe-box"><span>Observação XML</span><strong>${esc(invoice.notes)}</strong></div>` : ""}
    </div>
  `;
}

function formatDate(value) {
  if (!value) return "";
  const raw = value.toString().trim();
  const dateOnly = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (dateOnly) return `${dateOnly[3]}/${dateOnly[2]}/${dateOnly[1]}`;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString("pt-BR");
}

function productUnitValue(product) {
  return product.unitValue || (product.qty ? (product.value || 0) / product.qty : 0);
}

async function importBatchCanhotos(form) {
  const files = [...form.elements.files.files];
  const resultBox = document.querySelector("#batchCanhotoResult");
  if (!files.length) {
    resultBox.textContent = "Selecione pelo menos um arquivo.";
    return false;
  }

  if (!window.pdfjsLib || !window.Tesseract) {
    resultBox.textContent = "As bibliotecas de IA/OCR ainda não carregaram. Verifique a internet e tente novamente.";
    return false;
  }

  pdfjsLib.GlobalWorkerOptions.workerSrc = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
  resultBox.textContent = "Lendo arquivos e procurando números de NF...";
  const results = [];

  for (const file of files) {
    const canhotos = await extractCanhotoImages(file);
    if (!canhotos.length) {
      results.push(`${file.name}: não consegui localizar imagens para OCR.`);
      continue;
    }

    for (let index = 0; index < canhotos.length; index++) {
      resultBox.textContent = `OCR em ${file.name} - canhoto ${index + 1}/${canhotos.length}...`;
      const canhoto = canhotos[index];
      const text = await readCanhotoText(canhoto.dataUrl);
      const match = findInvoiceFromOcr(text);
      const invoice = match.invoice;

      if (!invoice) {
        const reason = match.reason || "NF não identificada.";
        results.push(`${file.name} / recorte ${index + 1}: ${reason}`);
        continue;
      }

      if (invoice.canhoto) {
        invoice.occurrences.push({
          type: "Canhoto preservado",
          note: `IA encontrou novo canhoto no arquivo ${file.name}, recorte ${index + 1}, mas a NF já tinha canhoto anexado.`,
          at: new Date().toLocaleString("pt-BR")
        });
        results.push(`${file.name} / recorte ${index + 1}: NF ${invoice.number} já tinha canhoto. Mantive o existente.`);
        continue;
      }

      invoice.canhoto = {
        name: `canhoto-NF-${invoice.number}.jpg`,
        type: "image/jpeg",
        size: canhoto.size,
        dataUrl: canhoto.dataUrl,
        source: "ocr",
        attachedAt: new Date().toLocaleString("pt-BR"),
        ocrText: text.slice(0, 1500)
      };
      invoice.occurrences.push({
        type: "Canhoto anexado por IA",
        note: `Arquivo ${file.name}, recorte ${index + 1}.`,
        at: new Date().toLocaleString("pt-BR")
      });
      applyAttachmentStatus(invoice, "Canhoto anexado pela IA");
      learnSupplierProfile(invoice.supplier, canhoto);
      results.push(`${file.name} / recorte ${index + 1}: anexado à NF ${invoice.number} (${invoice.supplier}).`);
    }
  }

  try {
    saveState();
  } catch (error) {
    results.push("Alguns arquivos podem ser grandes demais para salvar no navegador. Na versão com servidor isso fica definitivo no banco/arquivos.");
  }
  render();
  resultBox.innerHTML = results.map(esc).join("<br>");
  return true;
}

async function extractCanhotoImages(file) {
  const fileType = file.type || "";
  const lowerName = file.name.toLowerCase();
  if (fileType.startsWith("image/") || /\.(jpg|jpeg|png|webp|bmp)$/i.test(lowerName)) {
    const canvas = await fileToCanvas(file);
    return splitCanvasIntoCanhotos(canvas);
  }

  if (fileType !== "application/pdf" && !lowerName.endsWith(".pdf")) return [];

  const data = await file.arrayBuffer();
  const pdf = await pdfjsLib.getDocument({ data }).promise;
  const canhotos = [];

  for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
    const page = await pdf.getPage(pageNumber);
    const viewport = page.getViewport({ scale: 2 });
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d", { willReadFrequently: true });
    canvas.width = Math.floor(viewport.width);
    canvas.height = Math.floor(viewport.height);
    await page.render({ canvasContext: context, viewport }).promise;
    canhotos.push(...splitCanvasIntoCanhotos(canvas, { source: file.name, pageNumber }));
  }

  return canhotos;
}

function fileToCanvas(file) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      canvas.getContext("2d").drawImage(img, 0, 0);
      URL.revokeObjectURL(img.src);
      resolve(canvas);
    };
    img.onerror = reject;
    img.src = URL.createObjectURL(file);
  });
}

function splitCanvasIntoCanhotos(canvas, meta = {}) {
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const rowInk = [];

  for (let y = 0; y < canvas.height; y++) {
    let count = 0;
    for (let x = 0; x < canvas.width; x += 4) {
      const idx = (y * canvas.width + x) * 4;
      const r = image.data[idx];
      const g = image.data[idx + 1];
      const b = image.data[idx + 2];
      if (r < 238 || g < 238 || b < 238) count++;
    }
    rowInk.push(count);
  }

  const threshold = Math.max(8, Math.floor(canvas.width / 180));
  const bands = [];
  let start = null;

  rowInk.forEach((ink, y) => {
    if (ink > threshold && start === null) start = y;
    if ((ink <= threshold || y === rowInk.length - 1) && start !== null) {
      const end = y;
      if (end - start > 80) bands.push({ start, end });
      start = null;
    }
  });

  const merged = [];
  bands.forEach(band => {
    const previous = merged[merged.length - 1];
    if (previous && band.start - previous.end < 35) previous.end = band.end;
    else merged.push({ ...band });
  });

  const usefulBands = merged.filter(band => band.end - band.start > Math.max(70, canvas.height * 0.045));
  const isA4BatchPage = canvas.height > canvas.width * 1.15 && canvas.height > 900;
  const expectedPerPage = isA4BatchPage ? 6 : 1;
  const finalBands = isA4BatchPage && usefulBands.length < 5
    ? equalPageBands(canvas.height, expectedPerPage)
    : (usefulBands.length ? usefulBands : [{ start: 0, end: canvas.height }]);

  return finalBands.map((band, index) => {
    const padding = isA4BatchPage ? 10 : 18;
    const y = Math.max(0, band.start - padding);
    const height = Math.min(canvas.height - y, band.end - band.start + padding * 2);
    const cropped = document.createElement("canvas");
    cropped.width = canvas.width;
    cropped.height = height;
    cropped.getContext("2d").drawImage(canvas, 0, y, canvas.width, height, 0, 0, canvas.width, height);
    const dataUrl = cropped.toDataURL("image/jpeg", 0.88);
    return {
      dataUrl,
      index,
      size: Math.round((dataUrl.length * 3) / 4),
      crop: {
        pageNumber: meta.pageNumber || 1,
        yRatio: y / canvas.height,
        heightRatio: height / canvas.height,
        source: meta.source || ""
      }
    };
  }).filter(item => !isMostlyBlankDataUrl(item.dataUrl));
}

async function readCanhotoText(dataUrl) {
  const fullResult = await Tesseract.recognize(dataUrl, "eng");
  const focusedNfeBox = await cropNfeNumberBox(dataUrl);
  if (!focusedNfeBox) return fullResult.data.text || "";

  const boxResult = await Tesseract.recognize(focusedNfeBox, "eng");
  return `${fullResult.data.text || ""}\n${boxResult.data.text || ""}`;
}

function findInvoiceFromOcr(text) {
  const rawText = text || "";
  const normalizedText = normalizeText(rawText);
  const compact = rawText.replace(/\D/g, "");
  const digitGroups = [...rawText.matchAll(/\d[\d.\-/ ]{3,}\d/g)]
    .map(match => normalizeInvoiceNumber(match[0]))
    .filter(Boolean);
  const ocrNumbers = [...new Set([...digitGroups, compact].filter(number => number.length >= 5))];

  const candidates = state.invoices.filter(invoice => {
    const number = invoice.number.replace(/\D/g, "");
    const normalizedNumber = normalizeInvoiceNumber(number);
    return compact.includes(number)
      || compact.includes(normalizedNumber)
      || digitGroups.includes(normalizedNumber);
  });

  if (!candidates.length) {
    const fuzzyCandidates = state.invoices.filter(invoice =>
      ocrNumbers.some(number => likelySameInvoiceNumber(invoice.number, number))
    );
    const fuzzySupplierMatches = fuzzyCandidates.filter(invoice => supplierAppearsInText(invoice.supplier, normalizedText));
    if (fuzzySupplierMatches.length === 1) return { invoice: fuzzySupplierMatches[0], reason: "NF encontrada por aproximação e fornecedor." };
    if (fuzzyCandidates.length === 1) return { invoice: fuzzyCandidates[0], reason: "NF encontrada por aproximação." };
    return { invoice: null, reason: "NF não identificada." };
  }
  if (candidates.length === 1) return { invoice: candidates[0], reason: "NF encontrada." };

  const supplierMatches = candidates.filter(invoice => supplierAppearsInText(invoice.supplier, normalizedText));
  if (supplierMatches.length === 1) return { invoice: supplierMatches[0], reason: "NF e fornecedor encontrados." };

  const withoutCanhoto = candidates.filter(invoice => !invoice.canhoto);
  if (supplierMatches.length > 1) {
    const supplierWithoutCanhoto = supplierMatches.filter(invoice => !invoice.canhoto);
    if (supplierWithoutCanhoto.length === 1) return { invoice: supplierWithoutCanhoto[0], reason: "Fornecedor encontrado e NF sem canhoto." };
  }
  if (withoutCanhoto.length === 1 && !supplierMatches.length) return { invoice: withoutCanhoto[0], reason: "NF encontrada sem fornecedor no texto." };

  return {
    invoice: null,
    reason: `NF duplicada/ambígua (${candidates.map(invoice => invoice.supplier).join(", ")}). Cadastre ou confira o fornecedor.`
  };
}

function equalPageBands(height, count) {
  const headerTrim = 0;
  const footerTrim = 0;
  const usableHeight = height - headerTrim - footerTrim;
  const slice = usableHeight / count;
  return Array.from({ length: count }, (_, index) => ({
    start: Math.round(headerTrim + index * slice),
    end: Math.round(headerTrim + (index + 1) * slice)
  }));
}

function cropNfeNumberBox(dataUrl) {
  return dataUrlToCanvas(dataUrl).then(canvas => {
    const sourceX = Math.floor(canvas.width * 0.68);
    const sourceY = 0;
    const sourceWidth = Math.floor(canvas.width * 0.32);
    const sourceHeight = Math.floor(canvas.height * 0.76);
    const scale = 2.4;
    const cropped = document.createElement("canvas");
    cropped.width = Math.floor(sourceWidth * scale);
    cropped.height = Math.floor(sourceHeight * scale);
    const ctx = cropped.getContext("2d", { willReadFrequently: true });
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, cropped.width, cropped.height);
    ctx.drawImage(canvas, sourceX, sourceY, sourceWidth, sourceHeight, 0, 0, cropped.width, cropped.height);
    boostContrast(cropped);
    return cropped.toDataURL("image/png");
  }).catch(() => "");
}

function dataUrlToCanvas(dataUrl) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      canvas.getContext("2d").drawImage(image, 0, 0);
      resolve(canvas);
    };
    image.onerror = reject;
    image.src = dataUrl;
  });
}

function boostContrast(canvas) {
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
  for (let i = 0; i < image.data.length; i += 4) {
    const gray = image.data[i] * 0.299 + image.data[i + 1] * 0.587 + image.data[i + 2] * 0.114;
    const value = gray < 190 ? 0 : 255;
    image.data[i] = value;
    image.data[i + 1] = value;
    image.data[i + 2] = value;
  }
  ctx.putImageData(image, 0, 0);
}

function isMostlyBlankDataUrl() {
  return false;
}

function normalizeInvoiceNumber(value) {
  return (value || "").toString().replace(/\D/g, "").replace(/^0+/, "") || "0";
}

function likelySameInvoiceNumber(invoiceNumber, ocrNumber) {
  const expected = normalizeInvoiceNumber(invoiceNumber);
  const found = normalizeInvoiceNumber(ocrNumber);
  if (expected === found) return true;
  if (expected.length < 5 || found.length < 5) return false;
  if (expected.includes(found) || found.includes(expected)) return Math.abs(expected.length - found.length) <= 1;
  return levenshteinDistance(expected, found) <= 1;
}

function levenshteinDistance(a, b) {
  const dp = Array.from({ length: a.length + 1 }, () => Array(b.length + 1).fill(0));
  for (let i = 0; i <= a.length; i++) dp[i][0] = i;
  for (let j = 0; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return dp[a.length][b.length];
}

function normalizeText(value) {
  return (value || "").toString()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, " ")
    .trim();
}

function textHasAllWords(text, query) {
  const words = normalizeText(query).split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const haystack = normalizeText(text);
  return words.every(word => haystack.includes(word));
}

function supplierAliases(supplier) {
  const base = normalizeText(supplier);
  const aliases = {
    ITA: ["ITA", "LATICINIOS ITA", "LATICINIOS ITA IND COM", "LATICINIOS ITA IND COM ALIM"],
    DVL: ["DVL"],
    DANONE: ["DANONE"],
    "NATURAL ONE": ["NATURAL ONE", "NATURAL"],
    VIGOR: ["VIGOR"],
    "CANTO DE MINAS": ["CANTO DE MINAS", "CANTO"]
  };
  return [...new Set([base, ...(aliases[base] || [])].map(normalizeText).filter(Boolean))];
}

function supplierAppearsInText(supplier, normalizedText) {
  return supplierAliases(supplier).some(alias => normalizedText.includes(alias));
}

function learnSupplierProfile(supplier, canhoto) {
  if (!supplier || !canhoto?.crop) return;
  const key = normalizeText(supplier);
  const current = state.supplierProfiles[key] || {
    supplier,
    samples: 0,
    avgHeightRatio: 0,
    avgYRatio: 0,
    marker: "RECEBEMOS"
  };
  current.samples += 1;
  current.avgHeightRatio += (canhoto.crop.heightRatio - current.avgHeightRatio) / current.samples;
  current.avgYRatio += (canhoto.crop.yRatio - current.avgYRatio) / current.samples;
  current.lastUpdated = new Date().toLocaleString("pt-BR");
  state.supplierProfiles[key] = current;
}

function openCanhoto(id, field = "canhoto") {
  const invoice = byId(state.invoices, id);
  const attachment = invoice ? invoiceDocument(invoice, field) : null;
  if (!invoice || !attachment) return;
  activeCanhotoInvoiceId = id;
  activeCanhotoField = field;
  const title = documentTitle(field, invoice);
  document.querySelector("#canhotoTitle").textContent = title;
  document.querySelector("#canhotoMeta").textContent = `${invoice.supplier} | ${attachment.name} | anexado em ${attachment.attachedAt || "sem data"}`;
  const url = attachmentUrl(attachment);
  document.querySelector("#canhotoDownload").href = url;
  document.querySelector("#canhotoDownload").download = attachment.name || `${documentLabel(field).toLowerCase()}-${invoice.number}`;

  const plainMessage = `${documentLabel(field)} da NF ${invoice.number} - ${invoice.supplier}`;
  const message = encodeURIComponent(plainMessage);
  document.querySelector("#canhotoWhatsapp").href = `whatsapp://send?text=${message}`;
  document.querySelector("#canhotoEmail").href = `mailto:?subject=${message}&body=${message}`;

  const preview = document.querySelector("#canhotoPreview");
  if ((attachment.type || "").includes("pdf")) {
    preview.innerHTML = `<iframe title="${esc(title)}" src="${url}"></iframe>`;
  } else {
    preview.innerHTML = `<img alt="${esc(title)}" src="${url}">`;
  }
  document.querySelector("#canhotoModal").showModal();
}

async function shareActiveCanhoto() {
  const invoice = byId(state.invoices, activeCanhotoInvoiceId);
  const attachment = invoice ? invoiceDocument(invoice, activeCanhotoField) : null;
  if (!invoice || !attachment) return;
  const title = documentTitle(activeCanhotoField, invoice);
  if (!attachment.dataUrl && attachment.url) {
    const text = `${documentLabel(activeCanhotoField)} da NF ${invoice.number} - ${invoice.supplier}\n${attachment.url}`;
    if (navigator.share) {
      await navigator.share({ title, text, url: attachment.url });
      return;
    }
    window.open(`whatsapp://send?text=${encodeURIComponent(text)}`, "_blank");
    return;
  }
  const file = await dataUrlToFile(attachment.dataUrl, attachment.name || `${documentLabel(activeCanhotoField).toLowerCase()}-${invoice.number}`, attachment.type || "application/octet-stream");
  const shareData = {
    title,
    text: `${documentLabel(activeCanhotoField)} da NF ${invoice.number} - ${invoice.supplier}`,
    files: [file]
  };

  if (navigator.canShare?.({ files: [file] })) {
    await navigator.share(shareData);
    return;
  }

  alert("Este navegador não permite anexar o arquivo automaticamente. Use Baixar e envie pelo WhatsApp ou e-mail.");
}

function loadAuth() {
  try {
    return JSON.parse(localStorage.getItem(AUTH_KEY) || "{}");
  } catch {
    return {};
  }
}

function saveAuth(auth) {
  localStorage.setItem(AUTH_KEY, JSON.stringify(auth));
}

function userCanLogin(user, password) {
  const cleanUser = (user || "").trim();
  const digits = onlyDigits(cleanUser);
  if (cleanUser.toLowerCase() === "admin" && password === "1234") return { role: "gerencial", name: "Admin TPKLOG", user: "admin" };
  if (["coletor", "picking", "separacao", "separação"].includes(normalizeText(cleanUser).toLowerCase()) && password === "1234") {
    return { role: "coletor", name: "Coletor TPKLOG", user: "coletor" };
  }
  const driver = state.drivers.find(item => onlyDigits(item.cpf) === digits);
  if (driver && password === (driver.password || "1234")) {
    return { role: "motorista", name: driver.name, user: driver.cpf || digits, driverId: driver.id };
  }
  return null;
}

function showLoginGate(message = "") {
  const gate = document.querySelector("#loginGate");
  const auth = loadAuth();
  gate.classList.remove("hidden");
  const quick = document.querySelector("#quickLogin");
  quick.classList.toggle("hidden", !auth.trustedUser);
  quick.textContent = auth.trustedName ? `Entrar como ${auth.trustedName}` : "Entrar neste computador";
  const helper = document.querySelector("#loginForm .helper");
  if (message) helper.textContent = message;
}

function unlockSystem(session) {
  currentSession = session;
  const auth = {
    trustedUser: session.user,
    trustedName: session.name,
    role: session.role,
    driverId: session.driverId || "",
    lastActive: Date.now()
  };
  saveAuth(auth);
  document.querySelector("#loginGate").classList.add("hidden");
  resetInactivityTimer();
  configureRoleUi(session);
}

function quickUnlock() {
  const auth = loadAuth();
  if (!auth.trustedUser) return;
  unlockSystem({ user: auth.trustedUser, name: auth.trustedName || auth.trustedUser, role: auth.role || "gerencial", driverId: auth.driverId || "" });
}

let inactivityTimer = null;
function resetInactivityTimer() {
  const gateOpen = !document.querySelector("#loginGate")?.classList.contains("hidden");
  if (gateOpen) return;
  window.clearTimeout(inactivityTimer);
  inactivityTimer = window.setTimeout(() => {
    const auth = loadAuth();
    saveAuth({ ...auth, lockedAt: Date.now() });
    showLoginGate("Sessão bloqueada por 15 minutos sem uso. Neste computador cadastrado, você pode voltar com um clique.");
  }, INACTIVITY_LIMIT_MS);
}

function initAuth() {
  showLoginGate();
  document.querySelector("#loginForm").addEventListener("submit", event => {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.currentTarget));
    const session = userCanLogin(data.user, data.password);
    if (!session) {
      showToast("Usuário ou senha inválidos.", "warn");
      return;
    }
    event.currentTarget.reset();
    unlockSystem(session);
  });
  document.querySelector("#quickLogin").addEventListener("click", quickUnlock);
  ["click", "keydown", "mousemove", "touchstart"].forEach(eventName => {
    document.addEventListener(eventName, resetInactivityTimer, { passive: true });
  });
}

async function dataUrlToFile(dataUrl, name, type) {
  const response = await fetch(dataUrl);
  const blob = await response.blob();
  return new File([blob], name, { type });
}

async function runXmlImportModal() {
  const form = document.querySelector("#xmlImportForm");
  const button = document.querySelector("#runXmlImport");
  button.disabled = true;
  button.textContent = "Importando...";
  try {
    const summary = await importXmlFiles(form);
    if (!summary) return;
    form.reset();
    document.querySelector("#xmlImportModal").close();
    const type = summary.errors ? "warn" : "success";
    showToast(`Importação XML concluída: ${summary.imported} importada(s), ${summary.errors} erro(s).`, type);
  } finally {
    button.disabled = false;
    button.textContent = "Importar XMLs";
  }
}

async function runSpreadsheetImportModal() {
  const form = document.querySelector("#spreadsheetImportForm");
  const button = document.querySelector("#runSpreadsheetImport");
  button.disabled = true;
  button.textContent = "Importando...";
  try {
    const summary = await importSpreadsheetFiles(form);
    if (!summary) return;
    form.reset();
    document.querySelector("#spreadsheetImportModal").close();
    showToast(`Importação de planilha concluída: ${summary.imported} NF(s), ${summary.errors} erro(s).`, summary.errors ? "warn" : "success");
  } finally {
    button.disabled = false;
    button.textContent = "Importar planilha";
  }
}

function updateXmlFolderSelectionInfo() {
  const info = document.querySelector("#xmlFolderSelectionInfo");
  if (!info) return;
  const count = pendingXmlFolderFiles.filter(file => file.name.toLowerCase().endsWith(".xml")).length;
  info.textContent = count
    ? `${count} XML(s) acumulados em pasta(s). Pode escolher mais uma pasta antes de importar.`
    : "Use esta opção quando receber uma pasta cheia de XMLs do fornecedor. Pode escolher uma pasta, depois clicar novamente e escolher outra.";
}

function setupMenuReorder() {
  const nav = document.querySelector(".nav");
  if (!nav) return;
  const savedOrder = JSON.parse(localStorage.getItem("tpklog.menuOrder.v1") || "[]");
  savedOrder.forEach(view => {
    const button = nav.querySelector(`[data-view="${CSS.escape(view)}"]`);
    if (button) nav.appendChild(button);
  });
  nav.querySelectorAll(".nav-btn").forEach(button => {
    button.draggable = true;
    button.addEventListener("dragstart", () => {
      draggedMenuView = button.dataset.view;
      button.classList.add("dragging");
    });
    button.addEventListener("dragend", () => {
      button.classList.remove("dragging");
      draggedMenuView = "";
      localStorage.setItem("tpklog.menuOrder.v1", JSON.stringify([...nav.querySelectorAll(".nav-btn")].map(item => item.dataset.view)));
    });
    button.addEventListener("dragover", event => event.preventDefault());
    button.addEventListener("drop", event => {
      event.preventDefault();
      const dragged = nav.querySelector(`[data-view="${CSS.escape(draggedMenuView)}"]`);
      if (dragged && dragged !== button) nav.insertBefore(dragged, button);
    });
  });
}

setupMenuReorder();

document.querySelectorAll(".nav-btn").forEach(button => {
  button.addEventListener("click", () => {
    const config = roleConfig[currentSession?.role || "gerencial"] || roleConfig.gerencial;
    if (config.allowedViews && !config.allowedViews.has(button.dataset.view)) {
      showToast("Seu perfil não tem acesso a esta tela.", "warn");
      setView(config.defaultView);
      return;
    }
    setView(button.dataset.view);
  });
});

document.querySelectorAll("[data-open-modal]").forEach(button => {
  button.addEventListener("click", () => document.querySelector(`#${button.dataset.openModal}`).showModal());
});

document.querySelectorAll(".filters select").forEach(select => {
  select.addEventListener("change", () => {
    if (select.id === "cityFilter") refreshDistrictFilterOptions();
    render();
  });
});

document.querySelector("#nfFilter").addEventListener("input", render);
document.querySelector("#clientFilter").addEventListener("input", render);
document.querySelector("#startDateFilter").addEventListener("change", render);
document.querySelector("#endDateFilter").addEventListener("change", render);
document.querySelector("#cargoOrderFilter").addEventListener("input", () => {
  selectedCargoOrder = "";
  cargoOrderDetailFilter = "all";
  render();
});
["#productSupplierFilter", "#productCodeFilter", "#productNameFilter", "#productBarcodeFilter", "#productInvoiceSearch", "#productInvoiceQty", "#productInvoiceSupplier", "#productInvoiceNf"].forEach(selector => {
  document.querySelector(selector).addEventListener("input", renderProducts);
  document.querySelector(selector).addEventListener("change", renderProducts);
});
["#occurrenceStatusFilter", "#occurrenceSupplierFilter", "#occurrenceProtocolFilter", "#occurrenceChargeFilter"].forEach(selector => {
  document.querySelector(selector).addEventListener("input", renderOccurrences);
  document.querySelector(selector).addEventListener("change", renderOccurrences);
});
["#invoiceBillingSupplier", "#invoiceBillingOrder", "#billingCompany", "#billingMode"].forEach(selector => {
  document.querySelector(selector).addEventListener("input", () => {
    if (selector !== "#billingCompany") selectedBillingOrders.clear();
    renderBillingPreview();
  });
  document.querySelector(selector).addEventListener("change", () => {
    if (selector !== "#billingCompany") selectedBillingOrders.clear();
    renderBillingPreview();
  });
});
["#routeSearchFilter", "#routeStartFilter", "#routeEndFilter"].forEach(selector => {
  document.querySelector(selector).addEventListener("input", renderRoutes);
  document.querySelector(selector).addEventListener("change", renderRoutes);
});
["#towerCarFilter", "#towerDriverFilter", "#towerRouteFilter", "#towerDateFilter"].forEach(selector => {
  document.querySelector(selector)?.addEventListener("input", renderControlTower);
  document.querySelector(selector)?.addEventListener("change", renderControlTower);
});

document.querySelector("#mobileDriver").addEventListener("change", renderMobile);
document.querySelector("#mobileExpenseRoute").addEventListener("change", renderMobile);
document.querySelector("#mobileExpenseSupplier").addEventListener("change", renderMobile);
document.querySelectorAll("[data-mobile-mode]").forEach(button => {
  button.addEventListener("click", () => setMobileMode(button.dataset.mobileMode));
});
document.querySelector("#boardingScanButton")?.addEventListener("click", () => registerBoardingScan(document.querySelector("#boardingScanInput")?.value));
document.querySelector("#boardingScanInput")?.addEventListener("keydown", event => {
  if (event.key !== "Enter") return;
  event.preventDefault();
  registerBoardingScan(event.currentTarget.value);
});
document.querySelector("#mobilePickingRegister")?.addEventListener("click", () => registerMobilePickingCode(document.querySelector("#mobilePickingCode")?.value));
document.querySelector("#mobilePickingCode")?.addEventListener("keydown", event => {
  if (event.key !== "Enter") return;
  event.preventDefault();
  registerMobilePickingCode(event.currentTarget.value);
});
document.querySelector("#mobilePickingCamera")?.addEventListener("click", startMobilePickingCamera);
document.querySelector("#mobilePickingModal")?.addEventListener("close", stopMobilePickingCamera);
document.querySelector("#collectorOnlyMissing").addEventListener("change", renderPicking);
document.querySelector("#collectorInvoiceSearch").addEventListener("input", renderPicking);
document.querySelector("#toggleCollectorInvoices").addEventListener("click", () => {
  collectorInvoiceListOpen = !collectorInvoiceListOpen;
  renderPicking();
});
document.querySelector("#collectorBarcodeInput").addEventListener("keydown", event => {
  if (event.key !== "Enter") return;
  event.preventDefault();
  scanPickingBarcode(event.currentTarget.value);
  event.currentTarget.value = "";
});
document.querySelector("#startCollectorCamera").addEventListener("click", startCollectorCamera);
document.querySelector("#stopCollectorCamera").addEventListener("click", stopCollectorCamera);
document.querySelector("#collectorPhotoInput").addEventListener("change", event => {
  const [file] = [...event.currentTarget.files];
  readCollectorBarcodeImage(file);
  event.currentTarget.value = "";
});
document.querySelector("#finishCollectorPicking").addEventListener("click", finishCollectorPicking);
document.querySelector("#statusTypeSelect").addEventListener("change", syncStatusNoteRequirement);
document.querySelector("#closeCanhotoModal").addEventListener("click", () => document.querySelector("#canhotoModal").close());
document.querySelector("#shareCanhoto").addEventListener("click", shareActiveCanhoto);
document.querySelector("#closeDanfeModal").addEventListener("click", () => document.querySelector("#danfeModal").close());
document.querySelector("#closeRouteModal").addEventListener("click", () => document.querySelector("#routeModal").close());
document.querySelector("#printDanfe").addEventListener("click", () => {
  document.body.classList.add("printing-danfe");
  window.print();
  window.setTimeout(() => document.body.classList.remove("printing-danfe"), 500);
});
document.querySelector("#addFreightRule").addEventListener("click", addFreightRule);
document.querySelector("#resetFreightRules").addEventListener("click", resetFreightRules);
document.querySelector("#saveFreightRules").addEventListener("click", saveFreightRulesFromTable);
document.querySelector("#addRouteCostRule").addEventListener("click", addRouteCostRule);
document.querySelector("#resetRouteCostRules").addEventListener("click", resetRouteCostRules);
document.querySelector("#saveRouteCostRules").addEventListener("click", saveRouteCostRulesFromTable);
document.querySelector("#addXmlRule").addEventListener("click", addXmlRule);
document.querySelector("#resetXmlRules").addEventListener("click", resetXmlRules);
document.querySelector("#saveXmlRules").addEventListener("click", saveXmlRulesFromTable);
document.querySelector("#exportFilteredCsv").addEventListener("click", exportFilteredCsv);
document.querySelector("#exportBackup").addEventListener("click", exportBackup);
document.querySelector("#importBackupButton").addEventListener("click", () => document.querySelector("#importBackupFile").click());
document.querySelector("#importBackupFile").addEventListener("change", async event => {
  try {
    await importBackup(event.target.files[0]);
  } catch (error) {
    showToast(`Não consegui importar o backup: ${error.message}`, "warn");
  } finally {
    event.target.value = "";
  }
});

window.addEventListener("focus", () => {
  refreshRemoteForView(document.body.dataset.currentView || "dashboard");
});

document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    void saveStateCritical("Salvando antes de sair");
    return;
  }
  refreshRemoteForView(document.body.dataset.currentView || "dashboard");
});

document.querySelector("#runXmlImport").addEventListener("click", runXmlImportModal);
document.querySelector("#runSpreadsheetImport").addEventListener("click", runSpreadsheetImportModal);
document.querySelector("#copySellerRoutes").addEventListener("click", copySellerRouteSummary);
document.querySelector("#xmlImportForm [name='xmlFolder']").addEventListener("change", event => {
  pendingXmlFolderFiles = [...pendingXmlFolderFiles, ...event.target.files];
  const unique = new Map();
  pendingXmlFolderFiles.forEach(file => {
    const key = `${file.webkitRelativePath || file.name}|${file.size}|${file.lastModified}`;
    unique.set(key, file);
  });
  pendingXmlFolderFiles = [...unique.values()];
  event.target.value = "";
  updateXmlFolderSelectionInfo();
});
document.querySelector("#createRouteFromSelected").addEventListener("click", () => {
  const numbers = state.invoices.filter(invoice => selectedInvoiceIdsForRoute.has(invoice.id)).map(invoice => invoice.number);
  if (!numbers.length) return;
  setView("rotas");
  const form = document.querySelector("#routeBuilderForm");
  form.elements.invoiceNumbers.value = numbers.join("\n");
  renderRouteDraftSummary(form);
  form.scrollIntoView({ behavior: "smooth", block: "start" });
  showToast(`${numbers.length} NF(s) enviadas para montar rota. Complete motorista, veículo e data.`);
});
document.querySelector("#createPickingFromSelected").addEventListener("click", () => {
  generatePickingFromInvoiceIds([...selectedInvoiceIdsForRoute], "seleção de NFs");
});
document.querySelector("#selectAllInvoices").addEventListener("change", event => {
  filteredInvoices().forEach(invoice => {
    if (event.target.checked) selectedInvoiceIdsForRoute.add(invoice.id);
    else selectedInvoiceIdsForRoute.delete(invoice.id);
  });
  renderInvoices();
});
document.querySelector("#generateBillingPreview").addEventListener("click", generateBillingPreview);
document.querySelector("#printBillingPreview").addEventListener("click", printBillingPreview);
document.querySelector("#downloadBillingHtml").addEventListener("click", downloadBillingHtml);
document.querySelector("#emitServiceInvoiceDraft").addEventListener("click", emitServiceInvoiceDraft);

document.querySelector("#resetDemo").addEventListener("click", () => {
  state = normalizeState(structuredClone(demoData));
  selectedRouteId = state.routes[0]?.id || "";
  selectedCargoOrder = "";
  saveState();
  refreshFilters();
  render();
});

document.querySelector("#clearDemo").addEventListener("click", () => {
  state = normalizeState(structuredClone(emptyData));
  selectedRouteId = "";
  selectedCargoOrder = "";
  saveState();
  refreshFilters();
  render();
});

document.querySelector("#nfForm").addEventListener("submit", event => {
  if (event.submitter?.value === "cancel") return;
  event.preventDefault();
  addInvoice(event.currentTarget);
  event.currentTarget.reset();
  document.querySelector("#nfModal").close();
});

document.querySelector("#statusForm").addEventListener("submit", async event => {
  if (event.submitter?.value === "cancel") return;
  event.preventDefault();
  const saved = await registerStatus(event.currentTarget);
  if (!saved) return;
  event.currentTarget.reset();
  document.querySelector("#statusModal").close();
});

document.querySelector("#batchCanhotoForm").addEventListener("submit", async event => {
  if (event.submitter?.value === "cancel") return;
  event.preventDefault();
  await importBatchCanhotos(event.currentTarget);
});

document.querySelector("#xmlImportForm").addEventListener("submit", async event => {
  if (event.submitter?.value === "cancel") return;
  event.preventDefault();
  await runXmlImportModal();
});

document.querySelector("#spreadsheetImportForm").addEventListener("submit", async event => {
  if (event.submitter?.value === "cancel") return;
  event.preventDefault();
  await runSpreadsheetImportModal();
});

document.querySelector("#driverSheetImport").addEventListener("change", async event => {
  try {
    await importRegistrySpreadsheet([...event.target.files], "driver");
  } catch (error) {
    showToast(`Não consegui importar motoristas: ${error.message}`, "warn");
  } finally {
    event.target.value = "";
  }
});

document.querySelector("#vehicleSheetImport").addEventListener("change", async event => {
  try {
    await importRegistrySpreadsheet([...event.target.files], "vehicle");
  } catch (error) {
    showToast(`Não consegui importar veículos: ${error.message}`, "warn");
  } finally {
    event.target.value = "";
  }
});

document.querySelector("#productForm").addEventListener("submit", event => {
  if (event.submitter?.value === "cancel") return;
  event.preventDefault();
  saveProduct(event.currentTarget);
  event.currentTarget.reset();
  document.querySelector("#productModal").close();
});

document.querySelector("#driverForm").addEventListener("submit", async event => {
  event.preventDefault();
  await saveDriver(event.currentTarget);
});

document.querySelector("#helperForm").addEventListener("submit", async event => {
  event.preventDefault();
  await saveHelper(event.currentTarget);
});

document.querySelector("#vehicleForm").addEventListener("submit", async event => {
  event.preventDefault();
  await saveVehicle(event.currentTarget);
});

document.querySelector("#holidayForm").addEventListener("submit", event => {
  event.preventDefault();
  saveHoliday(event.currentTarget);
});

document.querySelector("#pickingForm").addEventListener("submit", event => {
  event.preventDefault();
  handlePickingForm(event.currentTarget);
});

document.querySelector("#driverExpenseForm").addEventListener("submit", async event => {
  event.preventDefault();
  await saveDriverExpense(event.currentTarget);
});

document.querySelector("#routeBuilderForm").addEventListener("submit", event => {
  event.preventDefault();
  if (routeBuilderSubmitting) return;
  routeBuilderSubmitting = true;
  const submit = event.submitter;
  if (submit) submit.disabled = true;
  try {
    const created = handleRouteBuilder(event.currentTarget);
    if (created) event.currentTarget.reset();
  } finally {
    routeBuilderSubmitting = false;
    if (submit) submit.disabled = false;
  }
});

document.querySelector("#routeBuilderForm").addEventListener("reset", () => {
  clearRouteConflicts();
  const form = document.querySelector("#routeBuilderForm");
  const predicted = form.querySelector("[name='predictedCost']");
  if (predicted) predicted.dataset.manual = "";
  window.setTimeout(() => {
    form.elements.date.value = new Date().toISOString().slice(0, 10);
    updateRouteCostPreview(form, true);
    renderRouteDraftSummary(form);
  }, 0);
});

document.querySelector("#routeBuilderForm").addEventListener("input", event => {
  if (event.target.name === "predictedCost") {
    event.target.dataset.manual = "true";
    renderRouteDraftSummary(event.currentTarget);
    return;
  }
  updateRouteCostPreview(event.currentTarget);
  renderRouteDraftSummary(event.currentTarget);
});

document.querySelector("#routeBuilderForm").addEventListener("change", event => {
  if (event.target.name === "vehicle") {
    const vehicle = vehicleOf(event.target.value);
    if (vehicle?.driverId) event.currentTarget.elements.driver.value = vehicle.driverId;
  }
  if (["vehicle", "loadType", "overnight"].includes(event.target.name)) updateRouteCostPreview(event.currentTarget);
  renderRouteDraftSummary(event.currentTarget);
});

document.addEventListener("click", async event => {
  const sortHeader = event.target.closest(".sort-header");
  const route = event.target.closest("[data-route]");
  const deleteRouteButton = event.target.closest("[data-delete-route]");
  const printRoute = event.target.closest("[data-print-route]");
  const mobileStatus = event.target.closest("[data-mobile-status]");
  const mobilePicking = event.target.closest("[data-open-mobile-picking]");
  const openStatus = event.target.closest("[data-open-status]");
  const viewCanhoto = event.target.closest("[data-view-canhoto]");
  const viewPartialProof = event.target.closest("[data-view-partial-proof]");
  const viewDanfe = event.target.closest("[data-view-danfe]");
  const editProduct = event.target.closest("[data-edit-product]");
  const editDriverButton = event.target.closest("[data-edit-driver]");
  const editHelperButton = event.target.closest("[data-edit-helper]");
  const editVehicleButton = event.target.closest("[data-edit-vehicle]");
  const selectCargoOrder = event.target.closest("[data-select-cargo-order]");
  const selectCargoOrderFilter = event.target.closest("[data-select-cargo-order-filter]");
  const generatePickingCargoOrder = event.target.closest("[data-generate-picking-cargo-order]");
  const cargoDetailFilter = event.target.closest("[data-cargo-detail-filter]");
  const toggleOperationalDriver = event.target.closest("[data-toggle-oper-driver]");
  const toggleOperationalReturn = event.target.closest("[data-toggle-oper-return]");
  const removeFreightRule = event.target.closest("[data-remove-freight-rule]");
  const removeRouteCostRule = event.target.closest("[data-remove-route-cost-rule]");
  const removeXmlRule = event.target.closest("[data-remove-xml-rule]");
  const removeRouteInvoice = event.target.closest("[data-remove-route-invoice]");
  const editHolidayButton = event.target.closest("[data-edit-holiday]");
  const removeHolidayButton = event.target.closest("[data-remove-holiday]");
  const resolveRouteConflictsButton = event.target.closest("#resolveRouteConflicts");
  const includePendingClientInvoices = event.target.closest("#includePendingClientInvoices");
  const continueWithoutPendingClientInvoices = event.target.closest("#continueWithoutPendingClientInvoices");

  if (sortHeader) {
    setTableSort(sortHeader.dataset.sortTable, sortHeader.dataset.sortKey);
    return;
  }
  if (deleteRouteButton) {
    event.stopPropagation();
    deleteRoute(deleteRouteButton.dataset.deleteRoute);
    return;
  }
  if (route) {
    openRouteModal(route.dataset.route);
  }
  if (printRoute) {
    printRouteReport(printRoute.dataset.printRoute);
  }
  if (resolveRouteConflictsButton) {
    resolvePendingRouteConflicts();
  }
  if (includePendingClientInvoices) {
    continuePendingClientPrompt(true);
  }
  if (continueWithoutPendingClientInvoices) {
    continuePendingClientPrompt(false);
  }
  if (selectCargoOrder) {
    selectedCargoOrder = selectCargoOrder.dataset.selectCargoOrder;
    cargoOrderDetailFilter = "all";
    document.querySelector("#cargoOrderFilter").value = selectedCargoOrder === "Ordem não informada" ? "" : selectedCargoOrder;
    if (document.querySelector("#danfeModal")?.open) document.querySelector("#danfeModal").close();
    setView("ordens");
  }
  if (selectCargoOrderFilter) {
    const order = selectCargoOrderFilter.dataset.selectCargoOrderFilter;
    document.querySelector("#cargoOrderFilter").value = order === "Ordem não informada" ? "" : order;
    selectedCargoOrder = order;
    cargoOrderDetailFilter = "all";
    setView("nfs");
  }
  if (generatePickingCargoOrder) {
    generatePickingFromCargoOrder(generatePickingCargoOrder.dataset.generatePickingCargoOrder);
  }
  if (cargoDetailFilter) {
    cargoOrderDetailFilter = cargoDetailFilter.dataset.cargoDetailFilter || "all";
    renderCargoOrders();
    updateSortHeaders();
  }
  if (toggleOperationalDriver) {
    const id = toggleOperationalDriver.dataset.toggleOperDriver;
    expandedOperationalDrivers.has(id) ? expandedOperationalDrivers.delete(id) : expandedOperationalDrivers.add(id);
    renderOperational();
    updateSortHeaders();
  }
  if (toggleOperationalReturn) {
    const id = toggleOperationalReturn.dataset.toggleOperReturn;
    expandedOperationalReturns.has(id) ? expandedOperationalReturns.delete(id) : expandedOperationalReturns.add(id);
    renderOperational();
    updateSortHeaders();
  }
  if (mobileStatus) {
    const [id, status] = mobileStatus.dataset.mobileStatus.split(":");
    openStatusModal(id, status);
  }
  if (mobilePicking) {
    openMobilePicking(mobilePicking.dataset.openMobilePicking);
  }
  const selectPickingJob = event.target.closest("[data-select-picking-job]");
  if (selectPickingJob) {
    state.activePickingJobId = selectPickingJob.dataset.selectPickingJob;
    syncActivePickingMirror();
    saveState();
    renderPicking();
    document.querySelector("#collectorBarcodeInput")?.focus();
  }
  if (openStatus) {
    openStatusModal(openStatus.dataset.openStatus);
  }
  if (viewCanhoto) {
    openCanhoto(viewCanhoto.dataset.viewCanhoto);
  }
  if (viewPartialProof) {
    openCanhoto(viewPartialProof.dataset.viewPartialProof, "partialReturnProof");
  }
  if (viewDanfe) {
    openDanfe(viewDanfe.dataset.viewDanfe);
  }
  if (editProduct) {
    openProductEditor(editProduct.dataset.editProduct);
  }
  if (editDriverButton) {
    editDriver(editDriverButton.dataset.editDriver);
  }
  if (editHelperButton) {
    editHelper(editHelperButton.dataset.editHelper);
  }
  if (editVehicleButton) {
    editVehicle(editVehicleButton.dataset.editVehicle);
  }
  if (removeFreightRule) {
    const id = removeFreightRule.dataset.removeFreightRule;
    state.freightRules = (state.freightRules || []).filter(rule => rule.id !== id);
    activeFreightRules = state.freightRules;
    renderFreightRules();
  }
  if (removeRouteCostRule) {
    const id = removeRouteCostRule.dataset.removeRouteCostRule;
    state.routeCostRules = (state.routeCostRules || []).filter(rule => rule.id !== id);
    renderRouteCostRules();
  }
  if (removeXmlRule) {
    const id = removeXmlRule.dataset.removeXmlRule;
    state.xmlRules = (state.xmlRules || []).filter(rule => rule.id !== id);
    activeXmlRules = state.xmlRules;
    renderXmlRules();
    updateSortHeaders();
  }
  if (editHolidayButton) {
    editHoliday(editHolidayButton.dataset.editHoliday);
  }
  if (removeHolidayButton) {
    state.holidays = (state.holidays || []).filter(holiday => holiday.id !== removeHolidayButton.dataset.removeHoliday);
    saveState();
    renderHolidays();
    updateSortHeaders();
  }
  if (removeRouteInvoice) {
    removeInvoiceFromRoute(removeRouteInvoice.dataset.removeRouteInvoice);
  }
});

document.addEventListener("submit", event => {
  const routeEdit = event.target.closest("[data-route-edit]");
  if (!routeEdit) return;
  event.preventDefault();
  saveRouteEdit(routeEdit);
});

document.addEventListener("change", async event => {
  const routeCostForm = event.target.closest("[data-route-edit]");
  if (routeCostForm && ["vehicleId", "loadType", "overnight"].includes(event.target.name)) {
    if (event.target.name === "vehicleId") {
      const vehicle = vehicleOf(event.target.value);
      if (vehicle?.driverId) routeCostForm.elements.driverId.value = vehicle.driverId;
    }
    updateRouteCostPreview(routeCostForm);
  }
  const canhotoInput = event.target.closest("[data-attach-canhoto]");
  const partialProofInput = event.target.closest("[data-attach-partial-proof]");
  const invoiceSelect = event.target.closest("[data-select-invoice-route]");
  const occurrenceCharge = event.target.closest("[data-occurrence-charge]");
  const billingOrderCheckbox = event.target.closest("[data-billing-order]");
  if (invoiceSelect) {
    invoiceSelect.checked ? selectedInvoiceIdsForRoute.add(invoiceSelect.dataset.selectInvoiceRoute) : selectedInvoiceIdsForRoute.delete(invoiceSelect.dataset.selectInvoiceRoute);
    renderInvoices();
  }
  if (billingOrderCheckbox) {
    const group = billingCandidateGroups().find(item => item.id === billingOrderCheckbox.dataset.billingOrder);
    if (billingOrderCheckbox.checked && group) {
      const selectedSupplier = billingCandidateGroups().find(item => selectedBillingOrders.has(item.id))?.supplier || "";
      if (selectedSupplier && selectedSupplier !== group.supplier) {
        billingOrderCheckbox.checked = false;
        showToast("Não misture fornecedores na mesma fatura. Gere uma pré-fatura por fornecedor.", "warn");
        return;
      }
      selectedBillingOrders.add(group.id);
    } else {
      selectedBillingOrders.delete(billingOrderCheckbox.dataset.billingOrder);
    }
    renderBillingPreview();
  }
  if (occurrenceCharge) {
    saveOccurrenceBilling(occurrenceCharge.dataset.occurrenceCharge, { chargeable: occurrenceCharge.checked });
  }
  if (canhotoInput && canhotoInput.files[0]) {
    await attachCanhoto(canhotoInput.dataset.attachCanhoto, canhotoInput.files[0]);
    canhotoInput.value = "";
  }
  if (partialProofInput && partialProofInput.files[0]) {
    await attachPartialReturnProof(partialProofInput.dataset.attachPartialProof, partialProofInput.files[0]);
    partialProofInput.value = "";
  }
});

document.addEventListener("input", event => {
  const occurrenceProtocol = event.target.closest("[data-occurrence-protocol]");
  if (occurrenceProtocol) {
    saveOccurrenceBilling(occurrenceProtocol.dataset.occurrenceProtocol, { protocol: occurrenceProtocol.value });
    return;
  }
  const routeCostForm = event.target.closest("[data-route-edit]");
  if (!routeCostForm) return;
  if (event.target.name === "predictedCost") {
    event.target.dataset.manual = "true";
    return;
  }
  if (["estimatedKm", "toll", "meal"].includes(event.target.name)) updateRouteCostPreview(routeCostForm);
});

document.addEventListener("paste", attachClipboardCanhoto);

async function bootstrapApp() {
  initAuth();
  const localLargeCache = await loadStateFromIndexedDb();
  const shouldUseLargeCache = localLargeCache
    && ((localLargeCache.invoices || []).length > (state.invoices || []).length || !localStorage.getItem(STORAGE_KEY));
  if (shouldUseLargeCache) {
    state = normalizeState(localLargeCache);
    selectedRouteId = state.routes[0]?.id || "";
    selectedCargoOrder = "";
  }
  refreshFilters();
  document.querySelector("#routeBuilderForm [name='date']").value = new Date().toISOString().slice(0, 10);
  renderRouteDraftSummary(document.querySelector("#routeBuilderForm"));
  render();
  await loadStateFromSupabase();
  window.setInterval(checkRemoteStateUpdates, 15000);
}

bootstrapApp();
