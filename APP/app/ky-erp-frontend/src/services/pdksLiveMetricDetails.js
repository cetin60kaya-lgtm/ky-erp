// A dashboard count is not a certified list unless both are from the same response.
export function pdksMetricCount(value,fresh){
  return fresh&&typeof value==="number"&&Number.isSafeInteger(value)&&value>=0?value:"—";
}
export function pdksMetricList(details,key,count,fresh){
  const rows=details?.[key];
  if(!fresh||typeof count!=="number"||!Number.isSafeInteger(count)||count<0||!Array.isArray(rows)||rows.length!==count)return null;
  const ids=rows.map(row=>String(row?.employeeId??""));
  if(ids.some(id=>!id)||new Set(ids).size!==ids.length)return null;
  return rows;
}
