/** One direction catalog for existing tenant roots and the accepted e-Belgeler tree. */
export type ArchiveDirection = "INVOICE_IN"|"INVOICE_OUT"|"ARCHIVE_OUT"|"DISPATCH_IN"|"DISPATCH_OUT";
const legacy:Record<ArchiveDirection,string>={INVOICE_IN:"GELEN-FATURA",INVOICE_OUT:"GIDEN-FATURA",ARCHIVE_OUT:"GIDEN-EARSIV",DISPATCH_IN:"GELEN-IRSALIYE",DISPATCH_OUT:"GIDEN-IRSALIYE"};
const corporate:Record<ArchiveDirection,string>={INVOICE_IN:"Gelen e-Fatura",INVOICE_OUT:"Giden e-Fatura",ARCHIVE_OUT:"Giden e-Arşiv",DISPATCH_IN:"Gelen e-İrsaliye",DISPATCH_OUT:"Giden e-İrsaliye"};
export function isCorporateArchiveRoot(root:unknown){return /(?:^|[\\/])e-Belgeler[\\/]?$/i.test(String(root??"").trim());}
export function archiveDirectionFolder(root:unknown,source:ArchiveDirection){return (isCorporateArchiveRoot(root)?corporate:legacy)[source];}
export const acceptedArchiveDirectionFolders=Object.freeze([...Object.values(legacy),...Object.values(corporate)]);
