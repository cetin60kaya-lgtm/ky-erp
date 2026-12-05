export const PRINT_AREAS = [
  ["FRONT", "Ön"],
  ["BACK", "Arka"],
  ["NECK", "Ense"],
  ["NECK_LABEL", "Ense Etiket"],
  ["LEFT_SLEEVE", "Sol Kol"],
  ["RIGHT_SLEEVE", "Sağ Kol"],
  ["LEFT_LEG", "Sol Paça"],
  ["RIGHT_LEG", "Sağ Paça"],
  ["POCKET", "Cep"],
  ["COLLAR", "Yaka"],
  ["FRONT_HEM", "Ön Etek"],
  ["BACK_HEM", "Arka Etek"],
  ["HOOD", "Kapüşon"],
  ["SIDE_PANEL", "Yan Panel"],
  ["STRIP", "Şerit"],
  ["OTHER", "Diğer"],
];

const areaNameKey = (value) => String(value ?? "").normalize("NFC").trim().toLocaleLowerCase("tr-TR");
const areaByCode = new Map(PRINT_AREAS);
const codeByName = new Map(PRINT_AREAS.map(([code, name]) => [areaNameKey(name), code]));

export function buildBulkPrintAreas(selectedFiles) {
  const operations = new Map();
  const files = selectedFiles.map((file) => {
    const suggestedCode = String(file.suggestedPrintAreaCode ?? "").trim().toUpperCase();
    const printAreaCode = areaByCode.has(suggestedCode)
      ? suggestedCode
      : codeByName.get(areaNameKey(file.suggestedPrintAreaName)) ?? "FRONT";
    if (!operations.has(printAreaCode)) {
      operations.set(printAreaCode, { printAreaCode, printAreaName: areaByCode.get(printAreaCode), channels: [] });
    }
    return { queueId: file.id, role: file.suggestedRole || "OTHER", printAreaCode };
  });
  return { files, operations: [...operations.values()] };
}
