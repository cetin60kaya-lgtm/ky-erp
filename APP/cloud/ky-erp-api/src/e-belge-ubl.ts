import {parseSoapXml} from "./isnet-soap-read.ts";
import {normalizedEttn} from "./e-belge-incoming-dispatch-identity.ts";
import { packageWeightFromItem } from "./e-belge-document-automation.ts";

type Row = Record<string, any>;

const text = (value: unknown) => value == null ? "" : String(value).trim();
const upper = (value: unknown) => text(value).toLocaleUpperCase("tr-TR");
const normalize = (value: unknown) =>
  upper(value)
    .replace(/İ/g, "I")
    .replace(/ı/g, "I")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^A-Z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
const directionOf = (value: unknown) => /OUT|GIDEN/i.test(upper(value)) ? "OUTGOING" : "INCOMING";

function documentTypeOf(value: unknown, direction: string) {
  const normalized = upper(value);
  if (/IRSALIYE|DISPATCH|DESPATCH/.test(normalized)) {
    return direction === "OUTGOING" ? "GIDEN_IRSALIYE" : "GELEN_IRSALIYE";
  }
  if (/IADE|RETURN/.test(normalized)) return "IADE_FATURA";
  if (/ARSIV/.test(normalized)) return "E_ARSIV";
  return direction === "OUTGOING" ? "GIDEN_FATURA" : "GELEN_FATURA";
}

function decodeXml(value: string) {
  return value
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .trim();
}

function xmlTag(xml: string, names: string[]) {
  for (const name of names) {
    const re = new RegExp(
      `<(?:[A-Za-z0-9_]+:)?${name}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/(?:[A-Za-z0-9_]+:)?${name}>`,
      "i",
    );
    const match = xml.match(re);
    if (match) return decodeXml(match[1].replace(/<[^>]+>/g, " ").replace(/\s+/g, " "));
  }
  return "";
}

/** Only root-level UBL basic fields can identify a document.
 * Supplier/customer PartyIdentification IDs must never become document IDs. */
function xmlRootField(xml: string, name: "ID" | "IssueDate" | "Note") {
  const tags = /<(\/?)(?:[A-Za-z0-9_]+:)?([A-Za-z0-9_]+)\b[^>]*>/g;
  let depth = 0;
  let rootStarted = false;
  for (const tag of xml.matchAll(tags)) {
    const closing = Boolean(tag[1]);
    const local = tag[2];
    if (closing) {
      if (rootStarted) {
        depth--;
        if (depth <= 0) break;
      }
      continue;
    }
    if (!rootStarted) {
      if (local !== "Invoice" && local !== "DespatchAdvice") continue;
      rootStarted = true;
    } else if (depth === 1 && local.toLowerCase() === name.toLowerCase()) {
      const rest = xml.slice((tag.index || 0) + tag[0].length);
      const match = rest.match(new RegExp(`^([^<]*)<\\/(?:[A-Za-z0-9_]+:)?${name}\\s*>`, "i"));
      if (match) return decodeXml(match[1]);
    }
    if (!/\/>$/.test(tag[0])) depth++;
  }
  return "";
}

function xmlBlocks(xml: string, name: string) {
  const re = new RegExp(
    `<(?:[A-Za-z0-9_]+:)?${name}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/(?:[A-Za-z0-9_]+:)?${name}>`,
    "gi",
  );
  return [...xml.matchAll(re)].map((match) => match[1]);
}

function trNumber(value: unknown) {
  let source = text(value).replace(/[^0-9,.-]/g, "");
  if (!source) return 0;
  const comma = source.lastIndexOf(",");
  const dot = source.lastIndexOf(".");
  const idx = Math.max(comma, dot);
  if (comma >= 0 && dot >= 0) {
    source = `${source.slice(0, idx).replace(/[,.]/g, "")}.${source.slice(idx + 1).replace(/[,.]/g, "")}`;
  } else if (comma >= 0) {
    source = source.replace(/\./g, "").replace(",", ".");
  }
  const parsed = Number(source);
  return Number.isFinite(parsed) ? parsed : 0;
}

function amount(block: string, name: string) {
  const re = new RegExp(`<(?:[A-Za-z0-9_]+:)?${name}[^>]*>([^<]+)</`, "i");
  return trNumber((block.match(re) || [])[1]);
}

function nestedId(block: string, name: string) {
  const inner = xmlBlocks(block, name)[0] || "";
  return xmlTag(inner, ["ID"]);
}

function lotFrom(item: string, line: string) {
  const instance = xmlBlocks(item, "ItemInstance")[0] || "";
  const lot = xmlBlocks(instance, "LotIdentification")[0] || "";
  const standard = xmlTag(lot, ["LotNumberID", "ID"]) || xmlTag(instance, ["SerialID"]);
  if (standard) return standard;
  for (const property of xmlBlocks(item, "AdditionalItemProperty")) {
    const name = normalize(xmlTag(property, ["Name"]));
    if (["LOT", "LOT NO", "LOT NUMARASI", "PARTI", "PARTI NO", "BATCH"].includes(name)) {
      const value = xmlTag(property, ["Value", "ValueQualifier"]);
      if (value) return value;
    }
  }
  const combined = `${xmlTag(line, ["Note"])} ${xmlTag(item, ["Description", "Name"])}`;
  // A printed column heading or "LOT NO" is not itself a LOT identifier.
  const found=combined.match(/\b(?:LOT|PART[İIıi]|BATCH)(?:\s+(?:NO|NUMARASI|NUMBER))?\s*[:#=-]\s*([A-Z0-9._/-]+)/i)
    || combined.match(/\b(?:LOT|PART[İIıi]|BATCH)\s+([A-Z0-9._/-]*\d[A-Z0-9._/-]*)\b/i);
  const value=text(found?.[1]);
  return /^(?:NO|NUMARASI|NUMBER|LOT|BATCH)$/i.test(value)?"":value;
}

function partyDetails(block: string) {
  const party=xmlBlocks(block,"Party")[0]||block;
  const postal=xmlBlocks(party,"PostalAddress")[0]||"";
  const contact=xmlBlocks(party,"Contact")[0]||"";
  const street=xmlTag(postal,["StreetName"]);
  const building=xmlTag(postal,["BuildingNumber"]);
  const city=xmlTag(postal,["CityName"]);
  const district=xmlTag(postal,["CitySubdivisionName","District"]);
  const postalCode=xmlTag(postal,["PostalZone"]);
  const country=xmlTag(xmlBlocks(postal,"Country")[0]||"",["Name"]);
  const taxOffice=xmlTag(xmlBlocks(party,"PartyTaxScheme")[0]||"",["Name"]);
  return {
    address:[street,building,district,city,postalCode,country].filter(Boolean).join(" ").trim().slice(0,500),
    phone:xmlTag(contact,["Telephone"]).slice(0,80),
    email:xmlTag(contact,["ElectronicMail"]).slice(0,160),
    taxOffice:taxOffice.slice(0,120),
  };
}

export function parseCanonicalEBelgeUbl(xml: string, directionInput: string): Row {
  // Reject entity/doctype wrappers; only real UBL Invoice and DespatchAdvice
  // roots can enter the canonical document pipeline.
  if (/<!DOCTYPE\b|<!ENTITY\b/i.test(xml)) {
    throw Object.assign(new Error("UBL XML DTD/ENTITY bildirimi içeremez."), {
      code: "UBL_TR_UNSAFE_XML",
    });
  }
  const root:Row=parseSoapXml(xml);
  const u="urn:oasis:names:specification:ubl:schema:xsd:",a=u+"CommonAggregateComponents-2",b=u+"CommonBasicComponents-2";
  const invoice = root.local==="Invoice"&&(root.uri===u+"Invoice-2"||root.uri==="");
  const dispatch = root.local==="DespatchAdvice"&&(root.uri===u+"DespatchAdvice-2"||root.uri==="");
  const rootValue=(name:string)=>{const ns=root.children.filter((n:Row)=>n.local===name&&(n.uri===b||(root.uri===""&&n.uri==="")));return ns.length===1&&!ns[0].children.length?text(ns[0].text):""};
  type TaxCheck = { value: string; reason: "OK" | "MISSING" | "AMBIGUOUS" | "INVALID" };
  const taxIdentity=(name:string):TaxCheck=>{
    const ps=root.children.filter((n:Row)=>n.uri===a&&n.local===name).flatMap((n:Row)=>n.children.filter((p:Row)=>p.uri===a&&p.local==="Party"));
    if(ps.length!==1)return {value:"",reason:ps.length?"AMBIGUOUS":"MISSING"};
    const ids=ps[0].children.filter((n:Row)=>n.uri===a&&n.local==="PartyIdentification").flatMap((n:Row)=>n.children.filter((v:Row)=>v.uri===b&&v.local==="ID"));
    const typed=ids.filter((v:Row)=>["VKN","TCKN"].includes(v.attrs.schemeID));
    const selected=typed.length?typed:ids.filter((v:Row)=>!v.attrs.schemeID);
    if(selected.length!==1)return {value:"",reason:selected.length?"AMBIGUOUS":"MISSING"};
    if(selected[0].children.length)return {value:"",reason:"INVALID"};
    const id=text(selected[0].text),scheme=selected[0].attrs.schemeID;
    const valid=(scheme==="TCKN"?/^\d{11}$/:scheme==="VKN"?/^\d{10}$/:/^\d{10,11}$/).test(id);
    return valid?{value:id,reason:"OK"}:{value:"",reason:id?"INVALID":"MISSING"};
  };
  if (!invoice && !dispatch) {
    throw Object.assign(new Error("Dosya UBL-TR fatura/irsaliye olarak tanınmadı."), {
      code: "UBL_TR_NOT_RECOGNIZED",
    });
  }

  const direction = directionOf(directionInput);
  const supplier =
    xmlBlocks(xml, "AccountingSupplierParty")[0] ||
    xmlBlocks(xml, "DespatchSupplierParty")[0] ||
    "";
  const customer =
    xmlBlocks(xml, "AccountingCustomerParty")[0] ||
    xmlBlocks(xml, "DeliveryCustomerParty")[0] ||
    "";
  const party = direction === "INCOMING" ? supplier : customer;
  const supplierDetails=partyDetails(supplier);
  const customerDetails=partyDetails(customer);
  const counterpartyDetails=direction==="INCOMING"?supplierDetails:customerDetails;
  const supplierName = xmlTag(supplier, ["RegistrationName", "Name"]);
  const supplierTax = taxIdentity(invoice?"AccountingSupplierParty":"DespatchSupplierParty");
  const supplierTaxNo = supplierTax.value;
  const customerName = xmlTag(customer, ["RegistrationName", "Name"]);
  const customerTax = taxIdentity(invoice?"AccountingCustomerParty":"DeliveryCustomerParty");
  const customerTaxNo = customerTax.value;
  const documentNo = rootValue("ID");
  const issueDate = rootValue("IssueDate");
  const legal = xmlBlocks(xml, "LegalMonetaryTotal")[0] || "";
  const taxTotalBlock = xmlBlocks(xml, "TaxTotal")[0] || "";
  const lineName = invoice ? "InvoiceLine" : "DespatchLine";
  // Explicit, parseable monetary fields distinguish an actual zero from
  // the legacy amount() fallback of zero when a field is absent.
  const explicitAmount = (value: string) => /^\d+(?:\.\d+)?$/.test(value) && Number.isFinite(Number(value));
  const explicitBase = xmlTag(legal, ["TaxExclusiveAmount"]) || xmlTag(legal, ["LineExtensionAmount"]);
  const explicitVat = xmlTag(taxTotalBlock, ["TaxAmount"]);
  const invoiceAmountsPresent = invoice && explicitAmount(explicitBase) && explicitAmount(explicitVat)
    && Number(explicitBase) === (amount(legal, "TaxExclusiveAmount") || amount(legal, "LineExtensionAmount"))
    && Number(explicitVat) === amount(taxTotalBlock, "TaxAmount");

  const lines = xmlBlocks(xml, lineName).map((block, index) => {
    const item = xmlBlocks(block, "Item")[0] || block;
    const price = xmlBlocks(block, "Price")[0] || block;
    const tax = xmlBlocks(block, "TaxTotal")[0] || "";
    const quantityName = invoice ? "InvoicedQuantity" : "DeliveredQuantity";
    const quantity = amount(block, quantityName);
    const unitCode = text(
      block.match(
        new RegExp(
          `<(?:[A-Za-z0-9_]+:)?${quantityName}[^>]*unitCode=["']([^"']+)["']`,
          "i",
        ),
      )?.[1],
    );

    const itemName=xmlTag(item, ["Name"]);
    const itemDescription=xmlTag(item, ["Description"]);
    const lineNote=xmlTag(block, ["Note"]);
    const description=itemName||itemDescription;
    const packaging=packageWeightFromItem(description,quantity,unitCode);
    return {
      lineNo: index + 1,
      productCode:
        nestedId(item, "BuyersItemIdentification") ||
        nestedId(item, "StandardItemIdentification"),
      supplierProductCode: nestedId(item, "SellersItemIdentification"),
      description,
      itemName,itemDescription,lineNote,
      ...packaging,
      quantity,
      unitCode,
      unitPrice: amount(price, "PriceAmount"),
      taxRate: amount(xmlBlocks(tax, "TaxSubtotal")[0] || tax, "Percent"),
      taxAmount: amount(tax, "TaxAmount"),
      discountTotal: xmlBlocks(block, "AllowanceCharge")
        .filter((value) => !/ChargeIndicator[^>]*>\s*true/i.test(value))
        .reduce((sum, value) => sum + amount(value, "Amount"), 0),
      lineTotal: amount(block, "LineExtensionAmount"),
      lotNo: lotFrom(item, block),
    };
  });

  // Missing essential document fields must never produce a new canonical
  // business record with an empty identity or no invoice/despatch lines.
  if (!documentNo || !/^\d{4}-\d{2}-\d{2}$/.test(issueDate) || !lines.length) {
    throw Object.assign(new Error("UBL-TR belge numarası, tarihi veya kalemleri eksik; belge kaydı oluşturulmadı."), {
      code: "UBL_TR_REQUIRED_FIELDS_MISSING",
    });
  }
  // Incomplete counterparty identities remain review-only; official XML
  // must not create a supplier/customer card based on a guessed name.
  const qualityIssues: string[] = [];
  if (!/^\d{10}(?:\d)?$/.test(supplierTaxNo)) qualityIssues.push("SUPPLIER_TAX_REVIEW");
  if (!/^\d{10}(?:\d)?$/.test(customerTaxNo)) qualityIssues.push("CUSTOMER_TAX_REVIEW");

  const dispatchReferences = xmlBlocks(xml, "DespatchDocumentReference")
    .map((block) => xmlTag(block, ["ID"]))
    .filter(Boolean);

  return {
    direction,
    documentType: documentTypeOf(invoice
      ? (xmlTag(xml, ["InvoiceTypeCode"]) || xmlTag(xml, ["ProfileID"]) || "INVOICE")
      : "DISPATCH", direction),
    documentNo,
    uuid: rootValue("UUID"),
    issueDate,
    dueDate: xmlTag(xml, ["DueDate"]),
    currency: xmlTag(xml, ["DocumentCurrencyCode"]) || "TRY",
    supplierName,
    supplierTaxNo,
    customerName,
    customerTaxNo,
    partyName: direction === "INCOMING" ? supplierName : customerName,
    partyTaxNo: direction === "INCOMING" ? supplierTaxNo : customerTaxNo,
    subtotal:
      amount(legal, "TaxExclusiveAmount") ||
      amount(legal, "LineExtensionAmount"),
    taxTotal: amount(taxTotalBlock, "TaxAmount"),
    discountTotal: amount(legal, "AllowanceTotalAmount"),
    payableTotal:
      amount(legal, "PayableAmount") ||
      amount(legal, "TaxInclusiveAmount"),
    lines,
    parserVersion: "ubl-tr-e-belge-v2",
    rawMetadata: {
      documentNote: xmlRootField(xml,"Note"),
      profileId: xmlTag(xml, ["ProfileID"]),
      invoiceTypeCode: xmlTag(xml, ["InvoiceTypeCode"]),
      dispatchReferences: [...new Set(dispatchReferences)],
      supplierName,
      supplierTaxNo,
      customerName,
      customerTaxNo,
      supplierDetails,
      customerDetails,
      partyAddress:counterpartyDetails.address,
      partyPhone:counterpartyDetails.phone,
      partyEmail:counterpartyDetails.email,
      partyTaxOffice:counterpartyDetails.taxOffice,
      invoiceAmountsPresent,
      ublVerified:qualityIssues.length === 0,
      ublQualityIssues:qualityIssues,
      // Fixed diagnostic vocabulary only; never copy XML, identifiers or names into intake errors.
      ublTaxIdentityDiagnostics:{supplier:supplierTax.reason,customer:customerTax.reason},
    },
  };
}

/** Safe, finite reason codes for office intake. Does not change acceptance. */
export function officeUblTaxReviewCode(parsed: Row): string | null {
  const meta=parsed.rawMetadata;
  if(meta?.ublVerified===true)return null;
  const issues=Array.isArray(meta?.ublQualityIssues)?meta.ublQualityIssues:[];
  const supplier=issues.includes("SUPPLIER_TAX_REVIEW"),customer=issues.includes("CUSTOMER_TAX_REVIEW");
  if(supplier&&customer)return "INTAKE_XML_BOTH_TAX_REVIEW";
  if(supplier||customer){
    const side=supplier?"SUPPLIER":"CUSTOMER";
    const reason=meta?.ublTaxIdentityDiagnostics?.[supplier?"supplier":"customer"];
    if(["MISSING","AMBIGUOUS","INVALID"].includes(reason))return "INTAKE_XML_"+side+"_TAX_"+reason;
  }
  return "INTAKE_XML_REVIEW";
}

/** Provider originals use lowercase UUIDs; the shared accounting identity uses uppercase. Normalize BOTH values, and never equate two invalid IDs. */
export function sameOfficeIntakeEttn(left:unknown,right:unknown):boolean {
  const a=normalizedEttn(left),b=normalizedEttn(right);
  return Boolean(a&&b&&a===b);
}
export function parseVerifiedOfficeIntakeUbl(xml:ArrayBuffer,identity:{no:string;date:string;ettn:string;direction:string}):Row {
  const parsed=parseCanonicalEBelgeUbl(new TextDecoder("utf-8",{fatal:true}).decode(xml),identity.direction);
  if(!sameOfficeIntakeEttn(parsed.uuid,identity.ettn)||parsed.documentNo!==identity.no||parsed.issueDate!==identity.date||!parsed.lines.length)throw Object.assign(Error("UBL identity or lines not verified"),{code:"INTAKE_XML_IDENTITY_REVIEW"});
  const taxReview=officeUblTaxReviewCode(parsed);
  if(taxReview)throw Object.assign(Error("UBL tax identity needs review"),{code:taxReview});
  return parsed;
}
