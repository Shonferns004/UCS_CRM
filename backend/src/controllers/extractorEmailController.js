import { emailFinderStatus, startEmailFinder } from '../extractor/emailFinder.js';
import { emailValidationStatus, startEmailValidation } from '../extractor/emailValidator.js';

export const findEmails = async (req, res) => {
  const limit = req.body?.limit;
  const scope = req.body?.scope;
  const result = await startEmailFinder({ limit, scope });
  return res.json(result);
};

export const emailStatus = async (_req, res) => {
  return res.json(await emailFinderStatus());
};

export const validateEmails = async (req, res) => {
  const result = await startEmailValidation({ limit: req.body?.limit });
  return res.json(result);
};

export const emailValidationStatusController = async (_req, res) => {
  return res.json(await emailValidationStatus());
};
