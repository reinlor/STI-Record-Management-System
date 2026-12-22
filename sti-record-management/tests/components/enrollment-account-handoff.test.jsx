import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

const enrollmentFiles = [
  { file: "src/pages/GuidancePersonnel/student-records/components/AddStudentModal.jsx" },
  { file: "src/pages/GuidancePersonnel/student-records/components/PhotoToTextModal.jsx" },
];

describe("student enrollment account handoff", () => {
  it.each(enrollmentFiles)("confirms the sent setup email and completes the normal flow in $file", ({ file }) => {
    const source = readFileSync(file, "utf8");
    expect(source).toMatch(/response\.data\?\.passwordResetEmailSent/);
    expect(source).toMatch(/password setup email was sent/);
    expect(source).toMatch(/onClose\(\)/);
  });

  it.each(enrollmentFiles)("keeps the created account visible when setup email fails in $file", ({ file }) => {
    const source = readFileSync(file, "utf8");
    expect(source).toMatch(/passwordResetEmailSent\) \{/);
    expect(source).toMatch(/Student record and account were created/);
    expect(source).toMatch(/failed to send/);
    expect(source).toMatch(/Verify the student's email address/);
    expect(source).toMatch(/Forgot Password/);
    expect(source).toMatch(/return;/);
  });

  it("does not include the retired password in enrollment UI copy", () => {
    const sources = enrollmentFiles.map(({ file }) => readFileSync(file, "utf8")).join("\n");
    expect(sources).not.toContain("student1234");
    expect(sources).not.toContain("Default Password");
    expect(sources).toContain("random password");
    expect(sources).toContain("password setup email");
  });
});
