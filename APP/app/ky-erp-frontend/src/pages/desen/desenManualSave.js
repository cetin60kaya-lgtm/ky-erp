// Only the acknowledged model receives this image; the existing upload API
// returns both the new file and its resulting primary image on that same model.
export async function finishManualDesignImage(saved, image, upload) {
  const id = saved?.id;
  if (typeof id !== "string" || !/^[A-Za-z0-9_-]{8,80}$/.test(id))
    throw Error("Model kaydı kimliği alınamadı; görsel yüklenmedi.");
  const result = await upload(id, image);
  const file = result?.file;
  const model = result?.model;
  if (model?.id !== id || !file?.id || file?.role !== "MODEL_IMAGE" || model?.mainImage?.id !== file.id)
    throw Error("Yüklenen ana görsel bu modelde doğrulanamadı.");
  return model;
}
