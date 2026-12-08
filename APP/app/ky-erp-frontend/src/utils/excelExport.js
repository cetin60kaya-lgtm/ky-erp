import {buildRowsXlsx} from "./rowsXlsx.js";

function normalize(value) {
  if (value === null || value === undefined) return "";
  return String(value);
}

export function exportRowsToExcelFile(fileName, sheetTitle, rows) {
  // Two-argument IK calls explicitly request native .xlsx; keep legacy three-argument callers compatible.
  if (Array.isArray(sheetTitle) && rows === undefined) {
    rows=sheetTitle;
    if (!rows.length) return false;
    const blob=new Blob([buildRowsXlsx(rows)],{type:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"});
    const link=document.createElement("a");
    const url=URL.createObjectURL(blob);
    link.href=url;link.download=fileName.endsWith(".xlsx")?fileName:fileName+".xlsx";
    try{document.body.appendChild(link);link.click();}finally{link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);}
    return true;
  }
  if (!rows || !rows.length) return;

  const headers = Object.keys(rows[0]);
  const headerHtml = headers.map((h) => `<th>${normalize(h)}</th>`).join("");
  const bodyHtml = rows
    .map((row) => {
      const cells = headers.map((h) => `<td>${normalize(row[h])}</td>`).join("");
      return `<tr>${cells}</tr>`;
    })
    .join("");

  const html = `
    <html xmlns:o="urn:schemas-microsoft-com:office:office"
          xmlns:x="urn:schemas-microsoft-com:office:excel"
          xmlns="http://www.w3.org/TR/REC-html40">
      <head>
        <meta charset="utf-8" />
        <title>${sheetTitle}</title>
      </head>
      <body>
        <table border="1">
          <thead><tr>${headerHtml}</tr></thead>
          <tbody>${bodyHtml}</tbody>
        </table>
      </body>
    </html>
  `;

  const blob = new Blob([html], { type: "application/vnd.ms-excel;charset=utf-8;" });
  const link = document.createElement("a");
  const url = URL.createObjectURL(blob);
  link.href = url;
  link.download = fileName.endsWith(".xls") ? fileName : `${fileName}.xls`;
  try {
    document.body.appendChild(link);
    link?.click();
  } finally {
    link.remove();
    URL.revokeObjectURL(url);
  }
}
