const genericResponse = Object.freeze({
  message: "If an account exists for that email, password reset instructions will be sent.",
});

function createPasswordResetHandler({ generateLink, deliver, logger = console }) {
  return async (req, res) => {
    try {
      const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
      if (email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        const link = await generateLink(email);
        await deliver(email, link);
      }
    } catch (error) {
      logger.error("Password reset request failed");
    }
    return res.status(200).json(genericResponse);
  };
}

module.exports = { createPasswordResetHandler, genericResponse };
