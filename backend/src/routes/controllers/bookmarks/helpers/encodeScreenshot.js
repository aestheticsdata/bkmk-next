const sharp = require("sharp");
const { httpError } = require("../../../../helpers/httpError");

/** What a screenshot weighs is decided here, for the upload and for the conversion script alike
 *  (BMK-80). Quality 80 took about 90 % off a sample of real captures with the text still sharp;
 *  AVIF only saved a couple of points more and took far longer to encode. */
const SCREENSHOT_EXTENSION = "webp";
const WEBP_OPTIONS = { quality: 80, effort: 6 };
const MAX_WIDTH = 1024;

/** An allow-list, because sharp opens far more than pictures of pages — SVG and PDF among them. */
const READABLE_FORMATS = new Set(["jpeg", "png", "webp"]);

/** The picture as WebP, at most 1024 wide and never enlarged. Takes a buffer or a path.
 *
 * `rotate()` with no angle applies the EXIF orientation: the metadata is not written back, so a phone
 * photo would otherwise lie on its side. */
const encodeScreenshot = async (input) => {
  const { format } = await sharp(input)
    .metadata()
    .catch(() => ({}));
  if (!READABLE_FORMATS.has(format)) throw httpError(400, "screenshot must be a png, jpeg or webp image");

  return sharp(input).rotate().resize({ width: MAX_WIDTH, withoutEnlargement: true }).webp(WEBP_OPTIONS).toBuffer();
};

module.exports = { encodeScreenshot, SCREENSHOT_EXTENSION };
