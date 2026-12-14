import { emailFinderStatus, startEmailFinder } from '../extractor/emailFinder.js';

export const findEmails = async (req, res) => {
  const limit = req.body?.limit;
  const scope = req.body?.scope;
  const result = await startEmailFinder({ limit, scope });
  return res.json(result);
};

export const emailStatus = async (_req, res) => {
  return res.json(await emailFinderStatus());
};
