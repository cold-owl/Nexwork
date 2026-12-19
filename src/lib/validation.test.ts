import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createProjectSchema,
  isSafeHttpUrl,
  registerSchema,
  slugifyProjectName,
} from './validation';

test('isSafeHttpUrl blocks javascript and data schemes', () => {
  assert.equal(isSafeHttpUrl('https://github.com/example/repo'), true);
  assert.equal(isSafeHttpUrl('http://localhost:3000'), true);
  assert.equal(isSafeHttpUrl('javascript:alert(1)'), false);
  assert.equal(isSafeHttpUrl('data:text/html,<script>alert(1)</script>'), false);
  assert.equal(isSafeHttpUrl('not-a-url'), false);
});

test('createProjectSchema allows new ideas without a repository URL', () => {
  const result = createProjectSchema.safeParse({
    name: 'Open Wind Tunnel',
    shortDescription: 'Low-cost educational wind tunnel telemetry toolkit.',
    fullDescription: 'Building sensor calibration firmware and browser visualization tools from scratch.',
    category: 'Research',
    projectType: 'new_idea',
    difficulty: 'beginner',
    technologies: ['Python', 'TypeScript'],
  });
  assert.equal(result.success, true);
});

test('registerSchema rejects short passwords and invalid usernames', () => {
  assert.equal(
    registerSchema.safeParse({
      displayName: 'Alex Kim',
      username: 'Bad Name!',
      email: 'alex@example.com',
      password: 'password123',
    }).success,
    false,
  );
  assert.equal(
    registerSchema.safeParse({
      displayName: 'Alex Kim',
      username: 'alex-kim',
      email: 'alex@example.com',
      password: 'short',
    }).success,
    false,
  );
});

test('slugifyProjectName normalizes titles safely', () => {
  assert.equal(slugifyProjectName('Kestrel Spatial Engine!'), 'kestrel-spatial-engine');
  assert.equal(slugifyProjectName('---'), 'project');
});
