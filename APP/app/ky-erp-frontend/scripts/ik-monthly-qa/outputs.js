// Local-only output interception. The actual controller builds the print HTML and Excel row arrays.
// Physical PDF/Excel rendering and print device are not tested by this stub.
import {qa} from "./api.js";
export async function printHtmlDocument({title,html}){qa.prints.push({title,html});return true}
export function exportRowsToExcelFile(name,rows){qa.excels.push({name,rows});return true}
