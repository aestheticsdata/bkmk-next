const assert = require("node:assert/strict");
const test = require("node:test");
const sharp = require("sharp");
const { encodeScreenshot } = require("./encodeScreenshot");

const picture = (width, height) => sharp({ create: { width, height, channels: 3, background: "#345" } });

test("a wide picture becomes a 1024 wide webp with its proportions", async () => {
  const { format, width, height } = await sharp(
    await encodeScreenshot(await picture(2048, 1000).png().toBuffer()),
  ).metadata();
  assert.deepEqual({ format, width, height }, { format: "webp", width: 1024, height: 500 });
});

test("a small picture keeps its size", async () => {
  const { width, height } = await sharp(await encodeScreenshot(await picture(300, 200).jpeg().toBuffer())).metadata();
  assert.deepEqual({ width, height }, { width: 300, height: 200 });
});

test("a phone photo is stored upright", async () => {
  const sideways = await picture(300, 200).withMetadata({ orientation: 6 }).jpeg().toBuffer();
  const { width, height } = await sharp(await encodeScreenshot(sideways)).metadata();
  assert.deepEqual({ width, height }, { width: 200, height: 300 });
});

test("anything but a png, jpeg or webp is refused with a 400", async () => {
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>');
  for (const input of [svg, Buffer.from("not a picture")]) {
    await assert.rejects(encodeScreenshot(input), { status: 400 });
  }
});
