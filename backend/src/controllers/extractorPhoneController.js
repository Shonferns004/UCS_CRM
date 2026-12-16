import { phoneValidationStatus, startPhoneValidation } from '../extractor/phoneValidator.js';

export const phoneValidationStats = async (_req, res) => {
  try {
    return res.json({ ok: true, ...(await phoneValidationStatus()) });
  } catch (err) {
    return res.status(500).json({ message: err?.message || 'Could not load phone validation status.' });
  }
};

export const validatePhoneNumbers = async (req, res) => {
  try {
    const result = await startPhoneValidation({ sessionId: req.body?.sessionId });
    return res.json({ ok: true, ...result });
  } catch (err) {
    const status = err?.status && err.status >= 400 && err.status < 600 ? err.status : 500;
    return res.status(status).json({ message: err?.message || 'Could not start phone validation.' });
  }
};
