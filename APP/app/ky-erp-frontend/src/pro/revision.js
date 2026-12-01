// Product revision plus the actual build source when supplied by the build system.
const source = import.meta.env.VITE_KYERP_PRO_SOURCE_SHA || "";
export const PRO_REVISION = "REV-20261201.01" + (/^[a-f0-9]{7,40}$/i.test(source) ? " · " + source.slice(0,7) : "");
