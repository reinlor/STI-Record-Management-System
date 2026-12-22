const nodemailer = require('nodemailer');

const EMAIL_USER = process.env.EMAIL_USER
const EMAIL_PASS = process.env.EMAIL_PASS

const transporter = nodemailer.createTransport({
    service: 'gmail',
    auth: {
        user: EMAIL_USER,
        pass: EMAIL_PASS,
    },
});

// Reset links are generated and delivered inside the trusted server process.
const sendPasswordResetEmail = async (email, link) => transporter.sendMail({
    from: EMAIL_USER,
    to: email,
    subject: "Password Reset",
    text: `Use this link to reset your password: ${link}`,
});

// Controller function for sending email
const createSendEmail = (sendMail = (options) => transporter.sendMail(options)) => async (req, res) => {
    const { to, template, name, recordType, status } = req.body || {};
    if (Object.keys(req.body || {}).some((key) => !["to", "template", "name", "recordType", "status"].includes(key))) return res.status(400).json({ error: "Invalid email template data" });
    if (typeof to !== "string" || to.length > 254 || !/^[^\s@]+@dasmarinas\.sti\.edu\.ph$/i.test(to)) return res.status(400).json({ error: "Invalid recipient" });
    const templates = {
        requestStatus: (data) => ({ subject: `Your ${data.recordType} request has been ${data.status}`, text: `Hello ${data.name}, your ${data.recordType} request has been ${data.status}.` }),
        referralStatus: (data) => ({ subject: `Your referral has been ${data.status}`, text: `Hello ${data.name}, your referral has been ${data.status}.` }),
    };
    const allowedStatuses = new Set(["Approved", "Rejected", "Pending", "Resolved", "In Progress"]);
    if (typeof template !== "string" || !Object.prototype.hasOwnProperty.call(templates, template) || typeof name !== "string" || !name.trim() || name.length > 100 || /[\r\n\u0000-\u001f]/.test(name) || typeof recordType !== "string" || !/^[A-Za-z][A-Za-z ]{0,39}$/.test(recordType) || !allowedStatuses.has(status)) return res.status(400).json({ error: "Invalid email template data" });
    const { subject, text } = templates[template]({ name, recordType, status });

    const mailOptions = {
        from: EMAIL_USER,
        to,
        subject,
        text,
    };

    try {
        await sendMail(mailOptions);
        res.status(200).json({
            message: "Email sent successfully"
        });
    }
    catch (error) {
        res.status(500).json({
            error: "Failed to send email",
        });
    }
};
const sendEmail = createSendEmail();

// Controller function for sending password reset email
module.exports = { sendEmail, sendPasswordResetEmail, createSendEmail }
