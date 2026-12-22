const { getAssessmentVersionCollection } = require("../models/assessmentVersionHistory.model");
const Joi = require('joi');

const versionSchema = Joi.object({
    version: Joi.string().trim().min(1).max(80).required(),
    description: Joi.string().trim().max(2000).allow("").default(""),
    changes: Joi.array().items(Joi.string().trim().max(500)).max(100).default([]),
}).unknown(false).required();

// Controller function for adding new version
const addVersion = async (req, res) => {
    try {
        const { error, value } = versionSchema.validate(req.body, { abortEarly: false });
        if (error) return res.status(400).json({ error: "Invalid assessment version data" });
        const newVersion = { ...value, createdAt: new Date().toISOString() };
        await getAssessmentVersionCollection().doc(String(Date.now())).set(newVersion);
        return res.status(201).json(newVersion);
    } catch (error) {
        return res.status(500).json({ error: "Failed to save assessment version" });
    }
};

// Controller function for retrieving all assessment versions

module.exports = {
    addVersion,
    versionSchema,
}

// Unfinisheed
