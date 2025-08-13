// middleware/requireActivePlanForClient.js
import mongoose from 'mongoose';
import { ClientModel } from '../db/clients.js';
import { Subscription } from '../models/Subscription.js';
import { Plan } from '../models/Plan.js';

function pickOwnerId(clientDoc) {
  // support any of these field names in your ClientModel
  return clientDoc.userId || clientDoc.ownerUserId || clientDoc.ownerId || null;
}

export async function requireActivePlanForClient(req, res, next) {
  try {
    const rawClientId =
      req.body.clientId || req.params.clientId || req.query.clientId;

    if (!rawClientId) {
      return res.status(400).json({ ok: false, code: 400, error: 'clientId is required' });
    }

    // Look up the client by _id (ObjectId) OR by clientId field
    let client = null;
    if (mongoose.Types.ObjectId.isValid(rawClientId)) {
      client = await ClientModel.findById(rawClientId);
    }
    if (!client) {
      client = await ClientModel.findOne({ clientId: rawClientId });
    }
    if (!client) {
      return res.status(404).json({ ok: false, code: 404, error: 'Client not found' });
    }

    const ownerId = pickOwnerId(client);
    if (!ownerId) {
      return res.status(400).json({
        ok: false,
        code: 400,
        error: 'This client is not linked to any owner user (missing userId/ownerId on Client)',
      });
    }

    const now = new Date();
    // active if now ∈ [startsAt, endsAt)
    const sub = await Subscription.findOne({
      userId: ownerId,
      status: { $in: ['active', 'canceled'] },
      startsAt: { $lte: now },
      endsAt: { $gt: now },
    }).sort({ endsAt: -1 });

    if (!sub) {
      return res.status(402).json({ ok: false, code: 402, error: 'No active subscription for this client' });
    }

    const plan = await Plan.findOne({ code: sub.planCode });
    const limit = plan?.messageLimit ?? 0;
    const used = sub.usage?.messagesSentThisPeriod ?? 0;

    if (limit && used >= limit) {
      return res.status(402).json({ ok: false, code: 402, error: 'Message limit exceeded for this client' });
    }

    // Attach to request for downstream use
    req.clientDoc = client;
    req.subscription = sub;
    req.plan = plan;
    req.subscriptionOwnerId = ownerId;

    next();
  } catch (err) {
    console.error('requireActivePlanForClient error:', err);
    res.status(500).json({ ok: false, code: 500, error: 'Server error' });
  }
}
