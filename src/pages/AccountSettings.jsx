import { useState } from "react";
import { requestJson } from "../services/api.js";
import "./AccountSettings.css";

export default function AccountSettings({ user, csrfToken, onUserUpdated }) {
  const [fullName, setFullName] = useState(user?.fullName || "");
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPasswords, setShowPasswords] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  const isAdmin = (user?.roles || []).includes("admin");
  const roleLabel = isAdmin ? "Administrator" : "Pharmacist";

  async function saveSettings(event) {
    event.preventDefault();
    setError("");
    setSuccess("");

    if (!fullName.trim()) {
      setError("Enter your full name.");
      return;
    }
    const passwordFieldsStarted = Boolean(
      currentPassword || newPassword || confirmPassword,
    );
    if (
      passwordFieldsStarted &&
      (!currentPassword || !newPassword || !confirmPassword)
    ) {
      setError("Fill in all three password fields to change your password.");
      return;
    }
    if (newPassword && newPassword !== confirmPassword) {
      setError("The new password and confirmation do not match.");
      return;
    }
    if (newPassword && newPassword.length < 8) {
      setError("New password must be at least 8 characters.");
      return;
    }
    const nameChanged = fullName.trim() !== (user?.fullName || "").trim();
    if (!nameChanged && !passwordFieldsStarted) {
      setError("No changes to save. Update your name or enter a new password.");
      return;
    }

    setSaving(true);
    try {
      const result = await requestJson("/api/auth/profile.php", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-CSRF-Token": csrfToken,
        },
        body: JSON.stringify({
          fullName: fullName.trim(),
          currentPassword,
          newPassword,
        }),
      });
      onUserUpdated?.(result.user);
      setFullName(result.user?.fullName || fullName.trim());
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setSuccess("Account settings saved.");
    } catch (saveError) {
      setError(saveError.message || "Could not save your account settings.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="section-page-content account-settings-page">
      <div className="user-page-heading">
        <div>
          <span className="ledger-kicker">MY ACCOUNT</span>
          <h2>Account Settings</h2>
          <p>Update your name and password, and review your assigned position.</p>
        </div>
      </div>

      <section className="account-settings-card">
        <div className="account-role-summary">
          <span className="account-role-avatar">
            {user?.fullName?.charAt(0)?.toUpperCase() || "U"}
          </span>
          <div>
            <strong>{user?.fullName}</strong>
            <span>{roleLabel} · {user?.username}</span>
          </div>
        </div>

        <form className="user-form account-settings-form" onSubmit={saveSettings}>
          <label>
            Full name
            <input
              autoComplete="name"
              maxLength={150}
              value={fullName}
              onChange={(event) => {
                setFullName(event.target.value);
                setSuccess("");
              }}
            />
          </label>

          <label>
            Position / title
            <input value={user?.positionTitle || "Not assigned"} readOnly />
          </label>
          <p className="account-position-note">
            Position changes and promotions, such as Pharmacist II to Pharmacist III, are updated by an administrator.
          </p>

          <div className="account-password-divider">
            <strong>Change password</strong>
            <span>Leave these fields blank to keep your current password.</span>
          </div>

          <label>
            Current password
            <input
              autoComplete="current-password"
              type={showPasswords ? "text" : "password"}
              value={currentPassword}
              onChange={(event) => {
                setCurrentPassword(event.target.value);
                setSuccess("");
              }}
            />
          </label>
          <label>
            New password
            <div className="user-password-field">
              <input
                autoComplete="new-password"
                minLength={8}
                type={showPasswords ? "text" : "password"}
                value={newPassword}
                onChange={(event) => {
                  setNewPassword(event.target.value);
                  setSuccess("");
                }}
              />
              <button
                className="user-password-visibility"
                type="button"
                aria-label={showPasswords ? "Hide passwords" : "Show passwords"}
                aria-pressed={showPasswords}
                onClick={() => setShowPasswords((visible) => !visible)}
              >
                {showPasswords ? "Hide" : "Show"}
              </button>
            </div>
          </label>
          <label>
            Confirm new password
            <input
              autoComplete="new-password"
              minLength={8}
              type={showPasswords ? "text" : "password"}
              value={confirmPassword}
              onChange={(event) => {
                setConfirmPassword(event.target.value);
                setSuccess("");
              }}
            />
          </label>

          {error && <p className="user-form-error" role="alert">{error}</p>}
          {success && <p className="account-settings-success" role="status">{success}</p>}

          <div className="user-form-actions">
            <button className="add-user-button" type="submit" disabled={saving}>
              {saving ? "Saving…" : "Save changes"}
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
