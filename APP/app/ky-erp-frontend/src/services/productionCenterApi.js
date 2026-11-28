import { apiDelete, apiGet, apiPatch, apiPost, apiPut } from "../utils/api";
import { selectableProductionCompanies } from "./productionCompanyOptions";

function unwrap(payload) {
  if (
    payload &&
    typeof payload === "object" &&
    payload.ok === true &&
    Object.prototype.hasOwnProperty.call(payload, "data")
  ) {
    return payload.data;
  }
  return payload;
}

function companyPayload(activeMainCompany, extra = {}) {
  const mainCompanyId =
    activeMainCompany?.id || activeMainCompany?.mainCompanyId || "";
  const mainCompanySlug =
    activeMainCompany?.slug || activeMainCompany?.mainCompanySlug || "";
  if (!mainCompanyId && !mainCompanySlug) {
    throw new Error("Ana firma hazır olmadan üretim merkezi açılamaz.");
  }
  return {
    mainCompanyId,
    mainCompanySlug,
    ...extra,
  };
}

// İmalat, Muhasebe > Firmalar & Cari'nin etkin firma kartlarını kullanır.
// Eski filtre yalnız CUSTOMER türünü kabul ediyor ve Tedarikçi olarak
// kayıtlı TAHA firmalarını boş listeye düşürüyordu. Rol değiştirilmez.
// Model için firma ID seçimi her zaman kullanıcıya aittir.
function withCustomerDictionary(payload) {
  const data = payload && typeof payload === "object" ? payload : {};
  return {
    ...data,
    companies: selectableProductionCompanies(data.companies),
    // Müşteri/tedarikçi unvanından ilk firmayı otomatik seçme.
    defaultCompany: null,
  };
}

const REQUIRED_POOL_CONTRACT = "kyerp-production-pools-v3";

export async function getProductionCenter(activeMainCompany, params = {}) {
  const response = unwrap(await apiGet(
    "/production-center",
    companyPayload(activeMainCompany, params),
  ));
  const requestedPool = String(params.pool || "").trim().toUpperCase();
  if (requestedPool && (response?.poolContract !== REQUIRED_POOL_CONTRACT ||
      response?.appliedPool !== requestedPool)) {
    // Eski Worker 723 modeli her havuza gönderebiliyor. Bu sayıları
    // tamamlandı/irsaliye/fatura olarak göstermek üretim kararını bozar.
    throw new Error("İmalat API sürümü güncel değil. Havuzlar karıştırılmadı; Worker yayını kontrol edilip liste yenilenmeli.");
  }
  return response;
}

export async function getProductionCenterReconciliation(activeMainCompany) {
  return unwrap(await apiGet("/model-flow/reconciliation", companyPayload(activeMainCompany)));
}

export async function getProductionCenterModel(activeMainCompany, modelId) {
  if (!modelId) throw new Error("Model seçilmedi.");
  return unwrap(
    await apiGet(
      `/production-center/models/${encodeURIComponent(modelId)}`,
      companyPayload(activeMainCompany),
    ),
  );
}

export async function getProductionCenterDictionaries(activeMainCompany) {
  return withCustomerDictionary(
    unwrap(
      await apiGet(
        "/production-center/dictionaries",
        companyPayload(activeMainCompany),
      ),
    ),
  );
}

export async function getProductionCenterRecent(
  activeMainCompany,
  params = {},
) {
  return unwrap(
    await apiGet(
      "/production-center/recent",
      companyPayload(activeMainCompany, params),
    ),
  );
}

export async function importProductionHistory(activeMainCompany, payload = {}) {
  return unwrap(await apiPost(
    "/production-center/history-import",
    companyPayload(activeMainCompany, payload),
  ));
}

export async function createProductionCenterEntries(
  activeMainCompany,
  payload = {},
) {
  return unwrap(
    await apiPost(
      "/production-center/entries/bulk",
      companyPayload(activeMainCompany, payload),
    ),
  );
}

// Same canonical writer; the distinct route protects old Worker deployments.
export async function createProductionSerialEntries(activeMainCompany, entries) {
  try {
    return unwrap(await apiPost("/production-center/entries/serial",
      companyPayload(activeMainCompany,{entries}),{timeoutMs:60000}));
  } catch(error) {
    if(error?.status===207 && Array.isArray(error?.payload?.data?.success) &&
      Array.isArray(error?.payload?.data?.failed))return error.payload.data;
    throw error;
  }
}

export async function createProductionCenterEntry(
  activeMainCompany,
  payload = {},
) {
  return unwrap(
    await apiPost(
      "/production-center/entries",
      companyPayload(activeMainCompany, payload),
    ),
  );
}

export async function updateProductionCenterEntry(
  activeMainCompany,
  entryId,
  payload = {},
) {
  return unwrap(
    await apiPatch(
      `/production-center/entries/${encodeURIComponent(entryId)}`,
      companyPayload(activeMainCompany, payload),
    ),
  );
}

export async function deleteProductionCenterEntry(activeMainCompany, entryId) {
  return unwrap(
    await apiDelete(
      `/production-center/entries/${encodeURIComponent(entryId)}`,
      companyPayload(activeMainCompany),
    ),
  );
}

export async function createProductionCenterModel(
  activeMainCompany,
  payload = {},
) {
  // Müşteri bilinmiyorsa listedeki ilk firmaya sessizce atama yapma.
  const nextPayload = { ...payload };
  return unwrap(
    await apiPost(
      "/production-center/models",
      companyPayload(activeMainCompany, nextPayload),
    ),
  );
}

export async function updateProductionCenterModel(
  activeMainCompany,
  modelId,
  payload = {},
) {
  return unwrap(
    await apiPut(
      `/production-center/models/${encodeURIComponent(modelId)}`,
      companyPayload(activeMainCompany, payload),
    ),
  );
}

export async function deleteProductionCenterModel(activeMainCompany, modelId) {
  return unwrap(
    await apiDelete(
      `/production-center/models/${encodeURIComponent(modelId)}`,
      companyPayload(activeMainCompany),
    ),
  );
}

export async function getProductionCenterMachines(activeMainCompany) {
  return unwrap(
    await apiGet(
      "/production-center/machines",
      companyPayload(activeMainCompany),
    ),
  );
}

export async function saveProductionCenterMachine(
  activeMainCompany,
  payload = {},
) {
  const id = payload?.id || payload?.machineNo || payload?.makineNo;
  if (id) {
    return unwrap(
      await apiPut(
        `/production-center/machines/${encodeURIComponent(id)}`,
        companyPayload(activeMainCompany, payload),
      ),
    );
  }
  return unwrap(
    await apiPost(
      "/production-center/machines",
      companyPayload(activeMainCompany, payload),
    ),
  );
}

export async function deleteProductionCenterMachine(activeMainCompany, machineId) {
  return unwrap(
    await apiDelete(
      `/production-center/machines/${encodeURIComponent(machineId)}`,
      companyPayload(activeMainCompany),
    ),
  );
}

// Advisory check: only anonymous group numbers and numeric draft information.
export async function reviewProductionDraft(activeMainCompany, rows) {
  const models=new Map(), machines=new Map(), regions=new Map();
  const group=(map,key)=>{if(!map.has(key))map.set(key,map.size+1);return map.get(key);};
  const safeRows=rows.map(row=>({modelGroup:group(models,row.modelId),machineGroup:group(machines,row.machineId),regionGroup:group(regions,row.printRegion),date:row.date,shift:row.shift,quantity:Number(row.quantity),printDefectQty:Number(row.printDefectQty??0),fabricDefectQty:Number(row.fabricDefectQty??0)}));
  return unwrap(await apiPost("/ai/production-review",companyPayload(activeMainCompany,{rows:safeRows}),{timeoutMs:30000}));
}
