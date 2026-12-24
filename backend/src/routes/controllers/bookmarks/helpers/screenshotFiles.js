const { mkdir, unlink, writeFile } = require("fs").promises;
const { v1: uuidv1 } = require("uuid");
const { uploadPath } = require("../../../controllers/bookmarks/helpers/constants");
const { encodeScreenshot, SCREENSHOT_EXTENSION } = require("./encodeScreenshot");
const screenshotsImagesBackup = require("../../../../screenshotsBackup/screenshotsBackup");

const createScreenshot = async ({ file, userID }) => {
  const image = await encodeScreenshot(file.buffer);

  const userDir = uploadPath + userID;
  await mkdir(userDir, { recursive: true });

  const fileName = `screenshot--user-${userID}-${uuidv1()}.${SCREENSHOT_EXTENSION}`;
  await writeFile(`${userDir}/${fileName}`, image);

  if (process.env.NODE_ENV === "production") {
    screenshotsImagesBackup(userDir, fileName, userID);
  }

  return fileName;
};

const deleteScreenshot = async ({ filename, userID }) => {
  const userDir = uploadPath + userID;
  try {
    await unlink(userDir + "/" + filename);
  } catch (e) {
    throw e;
  }
};

module.exports = {
  createScreenshot,
  deleteScreenshot,
};
