export function readIndexBackup(request:Request):Promise<any>;
export function restoreDesenIndexD1(db:D1Database,backup:unknown,slug:string):Promise<{status:"RESTORED"|"ALREADY_RESTORED";inserted:number;sha256:string;modelIds:string[]}>;
