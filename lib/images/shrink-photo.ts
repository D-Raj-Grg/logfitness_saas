// Browser only: uses Image and canvas.
const MAX_EDGE = 1200
/** Server Actions refuse a body over 1 MB, so stay clearly under it. */
const MAX_UPLOAD_BYTES = 900 * 1024

/** A phone camera hands over several megabytes; send a small JPEG instead. */
export async function shrinkPhoto(file: File) {
  const source = URL.createObjectURL(file)
  try {
    // An <img> applies the EXIF rotation, so the canvas gets it upright.
    const image = new Image()
    image.src = source
    await image.decode()

    const scale = Math.min(1, MAX_EDGE / Math.max(image.naturalWidth, image.naturalHeight))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale))
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale))
    const context = canvas.getContext('2d')
    if (!context) return null
    // JPEG has no transparency; without this a clear PNG turns black.
    context.fillStyle = '#fff'
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.drawImage(image, 0, 0, canvas.width, canvas.height)

    for (const quality of [0.85, 0.7, 0.55]) {
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, 'image/jpeg', quality)
      )
      if (blob && blob.size <= MAX_UPLOAD_BYTES) {
        return new File([blob], 'photo.jpg', { type: 'image/jpeg' })
      }
    }
    return null
  } catch {
    return null
  } finally {
    URL.revokeObjectURL(source)
  }
}
