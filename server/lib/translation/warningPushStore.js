'use strict';

// Separate from the HTTP line cache. The UTC counter is shared by warning translators.
var writeConcern = {w: 'majority', j: true, wtimeout: 2000};
var readConcern = {level: 'majority'};

function create(db) {
    var bundles = db.collection('warning.push.translations', {readConcern: readConcern});
    var usage = db.collection('translation.usage');
    var writes = Object.assign({writeConcern: writeConcern}, writeConcern);
    return {
        read: function (id) {
            return bundles.findOne({_id: id}, {readConcern: readConcern, maxTimeMS: 2000});
        },
        claim: async function (id, fields, owner, now) {
            try {
                await bundles.updateOne({_id: id}, {$setOnInsert: Object.assign({state: 'pending', attempts: 0,
                    nextAttemptAt: 0, createdAt: new Date(now)}, fields)}, Object.assign({upsert: true}, writes));
            } catch (error) {
                if (error.code !== 11000) throw error;
            }
            var result = await bundles.findOneAndUpdate({_id: id, attempts: {$lt: 3}, $or: [
                {state: 'pending', nextAttemptAt: {$lte: now}}, {state: 'working', leaseUntil: {$lte: now}}
            ]}, {$set: {state: 'working', owner: owner, leaseUntil: now + 90000}},
            Object.assign({returnOriginal: false, maxTimeMS: 2000}, writes));
            return result.value;
        },
        save: async function (id, owner, value, metadata, now) {
            var result = await bundles.updateOne({_id: id, state: 'working', owner: owner, leaseUntil: {$gt: now}}, {
                $set: Object.assign({}, value, metadata, {updatedAt: new Date(now)}),
                $unset: {owner: '', leaseUntil: '', nextAttemptAt: ''}
            }, writes);
            return result.matchedCount === 1;
        },
        release: function (claim, owner, now, invalid, retryMs) {
            var update = {$set: {state: invalid && claim.attempts >= 2 ? 'failed' : 'pending',
                nextAttemptAt: now + retryMs, updatedAt: new Date(now)}, $unset: {owner: '', leaseUntil: ''}};
            if (invalid) update.$inc = {attempts: 1};
            return bundles.updateOne({_id: claim._id, state: 'working', owner: owner, leaseUntil: {$gt: now}}, update, writes);
        },
        reserve: async function (day, limit) {
            if (limit <= 0) return false;
            try {
                await usage.findOneAndUpdate({_id: day, calls: {$lt: limit}}, {$inc: {calls: 1},
                    $setOnInsert: {failures: 0, inputTokens: 0, outputTokens: 0}},
                    Object.assign({upsert: true, maxTimeMS: 2000}, writes));
                return true;
            } catch (error) {
                if (error.code === 11000) return false;
                throw error;
            }
        },
        failure: function (day) { return usage.updateOne({_id: day}, {$inc: {failures: 1}}, writes); }
    };
}

module.exports = {create: create};
