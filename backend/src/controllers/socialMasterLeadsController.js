import {
  getMasterLeadDetail,
  getMasterLeadsOverview,
  listMasterLeads,
  runMasterLeadSync,
} from '../services/masterLeadsService.js';

const sendError = (res, err) => {
  const status = err?.status || 500;
  console.error('[master-leads]', err?.message || err);
  res.status(status).json({ message: err?.message || 'Something went wrong' });
};

export const getOverview = async (req, res) => {
  try {
    const data = await getMasterLeadsOverview();
    res.json(data);
  } catch (err) {
    sendError(res, err);
  }
};

export const listLeads = async (req, res) => {
  try {
    const data = await listMasterLeads(req.query || {});
    res.json(data);
  } catch (err) {
    sendError(res, err);
  }
};

export const getLead = async (req, res) => {
  try {
    const data = await getMasterLeadDetail(req.params.id);
    res.json(data);
  } catch (err) {
    sendError(res, err);
  }
};

export const syncLeads = async (req, res) => {
  try {
    const source = req.body?.source || req.query?.source || 'all';
    const data = await runMasterLeadSync({ source });
    if (data?.busy) {
      return res.status(409).json(data);
    }
    res.json(data);
  } catch (err) {
    sendError(res, err);
  }
};
