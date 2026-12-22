const admin = require('firebase-admin');
const { getSurveyResponsesCollection } = require('../models/surveyResponseModel');
const { getAssessmentExamCollection } = require('../models/assessmentExamModel');
const crypto = require('crypto');

const normalizeAnswer = (a) => {
    if (typeof a === 'string') return a;
    if (!a) return '(no answer)';
    if (typeof a === 'object') return a.answer ?? JSON.stringify(a);
    return String(a);
};

// controllers/surveyResponseController.js
const createSubmitSurvey = ({ getSurvey = getAssessmentExamCollection, getResponses = getSurveyResponsesCollection, firestore = () => admin.firestore() } = {}) => async (req, res) => {
  try {
    const body = req.body && typeof req.body === "object" && !Array.isArray(req.body) ? req.body : {};
    const { surveyName, responses, meta = null } = body;
    const studentId = req.user?.uid;
    if (req.user?.role !== "Student") return res.status(403).json({ error: "Insufficient permissions" });
    if (typeof studentId !== "string" || !studentId) return res.status(403).json({ error: "Student identity is unavailable" });
    if (Object.prototype.hasOwnProperty.call(body, "studentId") && body.studentId !== studentId) return res.status(403).json({ error: "Student identity mismatch" });

  if (typeof surveyName !== "string" || !surveyName) return res.status(400).json({ error: "surveyName is required" });
    if (!Array.isArray(responses) || responses.length === 0)
      return res.status(400).json({ error: "responses (array) is required" });
  if (responses.some((response) => !response || typeof response !== "object" || Array.isArray(response))) return res.status(400).json({ error: "Invalid survey responses" });

    const surveyDoc = await getSurvey().doc("assessmentForm").get();
    const survey = surveyDoc.data()?.surveys?.[surveyName];
    if (!survey || survey.isReleased !== true) return res.status(400).json({ error: "Survey is unavailable" });
    if (Array.isArray(survey.questions) && responses.length !== survey.questions.length) {
      return res.status(400).json({ error: "Response count must match the survey question count" });
    }

    // ✅ Check if student already submitted this survey
    const responseId = crypto.createHash("sha256").update(JSON.stringify([surveyName, studentId])).digest("hex");
    const responseRef = getResponses().doc(responseId);
    // compute totalScore if scores are provided
    const numericScores = responses
      .map((r) => (typeof r.score === "number" ? r.score : null))
      .filter((s) => s !== null);
    const totalScore =
      numericScores.length > 0 ? numericScores.reduce((a, b) => a + b, 0) : null;

    const payload = {
      surveyName,
      responses,
      studentId,
      meta,
      totalScore,
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
    };

    const created = await firestore().runTransaction(async (transaction) => {
      const existing = await transaction.get(responseRef);
      if (existing.exists) return false;
      const responsesCollection = getResponses();
      if (typeof responsesCollection.where === "function") {
        const legacy = await transaction.get(
          responsesCollection.where("surveyName", "==", surveyName).where("studentId", "==", studentId).limit(1)
        );
        if (!legacy.empty) return false;
      }
      transaction.create(responseRef, payload);
      return true;
    });
    if (!created) return res.status(409).json({ error: "You have already completed this survey." });

    return res.status(201).json({ message: "Submission saved", id: responseRef.id });
  } catch (err) {
    console.error("submitSurvey failed");
    return res.status(500).json({ error: "Failed to save survey submission" });
  }
};
const submitSurvey = createSubmitSurvey();


/**
 * GET /exam/summary/getAll
 * Returns a list of surveys with counts of submissions
 */
const getAllSummaries = async (req, res) => {
    try {
        const snapshot = await getSurveyResponsesCollection().get();
        if (snapshot.empty) return res.status(200).json({ summaries: [] });

        const counts = {};
        snapshot.forEach((doc) => {
            const d = doc.data();
            if (!d || !d.surveyName) return;
            counts[d.surveyName] = (counts[d.surveyName] || 0) + 1;
        });

        const summaries = Object.keys(counts).map((k) => ({ surveyName: k, totalSubmissions: counts[k] }));
        return res.status(200).json({ summaries });
    } catch (err) {
        console.error('getAllSummaries:', err);
        return res.status(500).json({ error: err.message });
    }
};

/**
 * GET /exam/summary/get/:surveyName
 * Returns aggregated statistics for one survey
 */
const getSurveySummary = async (req, res) => {
    try {
        const { surveyName } = req.params;
        if (!surveyName) return res.status(400).json({ error: 'surveyName param is required' });

        const qSnap = await getSurveyResponsesCollection().where('surveyName', '==', surveyName).get();
        if (qSnap.empty) return res.status(200).json({ surveyName, totalSubmissions: 0, questions: [] });

        const stats = {}; // question -> { counts: {option: count}, totalResponses, scoreSum, scoreCount }

        qSnap.forEach((doc) => {
            const d = doc.data();
            const responses = d.responses || [];
            responses.forEach((r) => {
                const question = r.question || '(unknown question)';
                const answer = normalizeAnswer(r.selectedAnswer);
                if (!stats[question]) {
                    stats[question] = { counts: {}, totalResponses: 0, scoreSum: 0, scoreCount: 0 };
                }
                stats[question].counts[answer] = (stats[question].counts[answer] || 0) + 1;
                stats[question].totalResponses += 1;
                if (typeof r.score === 'number') {
                    stats[question].scoreSum += r.score;
                    stats[question].scoreCount += 1;
                }
            });
        });

        // format result
        const questions = Object.keys(stats).map((q) => {
            const s = stats[q];
            const counts = s.counts;
            const total = s.totalResponses;
            const percentages = {};
            Object.keys(counts).forEach((k) => {
                percentages[k] = Math.round((counts[k] / total) * 10000) / 100; // 2 decimals %
            });
            const averageScore = s.scoreCount > 0 ? Math.round((s.scoreSum / s.scoreCount) * 100) / 100 : null;
            return {
                question: q,
                totalResponses: total,
                counts,
                percentages,
                averageScore,
            };
        });

        return res.status(200).json({ surveyName, totalSubmissions: qSnap.size, questions });
    } catch (err) {
        console.error('getSurveySummary:', err);
        return res.status(500).json({ error: err.message });
    }
};

const getRawResponses = async (req, res) => {
    try {
        const { surveyName } = req.params;
        if (!surveyName) return res.status(400).json({ error: 'surveyName param is required' });

        const qSnap = await getSurveyResponsesCollection().where('surveyName', '==', surveyName).get();
        const responses = [];
        qSnap.forEach((doc) => {
            const d = doc.data();
            responses.push({
                studentId: d.studentId,
                responses: d.responses || [],
            });
        });
        return res.status(200).json({ responses });
    } catch (err) {
        console.error('getRawResponses:', err);
        return res.status(500).json({ error: err.message });
    }
};

module.exports = {
    submitSurvey,
    createSubmitSurvey,
    getAllSummaries,
    getSurveySummary,
    getRawResponses
};
