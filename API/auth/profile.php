<?php
declare(strict_types=1);

require_once dirname(__DIR__) . '/bootstrap.php';

api_require_method('POST');
$user = api_require_roles(['admin', 'pharmacist']);
api_require_csrf();
$body = api_json_body();

$fullName = trim(is_string($body['fullName'] ?? null) ? $body['fullName'] : '');
$currentPassword = is_string($body['currentPassword'] ?? null) ? $body['currentPassword'] : '';
$newPassword = is_string($body['newPassword'] ?? null) ? $body['newPassword'] : '';

if ($fullName === '' || mb_strlen($fullName) > 150) {
    api_json(422, ['error' => 'Full name must be between 1 and 150 characters.']);
}
if ($newPassword !== '' && strlen($newPassword) < 8) {
    api_json(422, ['error' => 'New password must be at least 8 characters.']);
}
if (($currentPassword === '') !== ($newPassword === '')) {
    api_json(422, ['error' => 'Enter both your current and new password to change your password.']);
}

$connection = api_db();
try {
    $connection->beginTransaction();
    $statement = $connection->prepare(
        'SELECT password_hash FROM users WHERE user_id = :user_id AND is_active = 1 FOR UPDATE'
    );
    $statement->execute(['user_id' => $user['id']]);
    $passwordHash = $statement->fetchColumn();
    if (!is_string($passwordHash)) {
        $connection->rollBack();
        api_json(401, ['error' => 'Your account is no longer active. Sign in again.']);
    }
    if ($newPassword !== '' && !password_verify($currentPassword, $passwordHash)) {
        $connection->rollBack();
        api_json(422, ['error' => 'Your current password is incorrect.']);
    }

    $update = $connection->prepare('UPDATE users SET full_name = :full_name WHERE user_id = :user_id');
    $update->execute(['full_name' => $fullName, 'user_id' => $user['id']]);
    if ($newPassword !== '') {
        $passwordUpdate = $connection->prepare(
            'UPDATE users SET password_hash = :password_hash WHERE user_id = :user_id'
        );
        $passwordUpdate->execute([
            'password_hash' => password_hash($newPassword, PASSWORD_DEFAULT),
            'user_id' => $user['id'],
        ]);
    }
    $connection->commit();
} catch (PDOException $error) {
    if ($connection->inTransaction()) {
        $connection->rollBack();
    }
    error_log('Pharmacy API profile update failed: ' . $error->getMessage());
    api_json(500, ['error' => 'Could not update your account settings.']);
}

$updatedUser = api_current_user($connection);
api_json(200, ['user' => $updatedUser]);
