const test = require("node:test");
const assert = require("node:assert/strict");

const { trainLinearRegression, predict, rSquared } = require("../src/regression");

test("trainLinearRegression recovers a known linear relationship (y = 2x + 3)", () => {
  const X = [[0], [1], [2], [3], [4], [5]];
  const y = [3, 5, 7, 9, 11, 13];

  const coefficients = trainLinearRegression(X, y);

  assert.equal(coefficients.length, 2);
  assert.ok(Math.abs(coefficients[0] - 3) < 0.01, `intercept ~3, got ${coefficients[0]}`);
  assert.ok(Math.abs(coefficients[1] - 2) < 0.01, `slope ~2, got ${coefficients[1]}`);
});

test("predict uses trained coefficients correctly", () => {
  const coefficients = [3, 2]; // y = 3 + 2x
  assert.equal(predict(coefficients, [0]), 3);
  assert.equal(predict(coefficients, [10]), 23);
});

test("predict throws on mismatched feature/coefficient length", () => {
  assert.throws(() => predict([1, 2, 3], [1]));
});

test("trainLinearRegression handles multiple features", () => {
  // y = 1 + 2*x1 + 3*x2 (noise-free)
  const X = [
    [0, 0],
    [1, 0],
    [0, 1],
    [1, 1],
    [2, 1],
    [1, 2],
  ];
  const y = X.map(([x1, x2]) => 1 + 2 * x1 + 3 * x2);

  const coefficients = trainLinearRegression(X, y);
  const prediction = predict(coefficients, [2, 2]);

  assert.ok(Math.abs(prediction - (1 + 2 * 2 + 3 * 2)) < 0.05);
});

test("rSquared is close to 1 for a near-perfect linear fit", () => {
  const X = [[0], [1], [2], [3], [4]];
  const y = [1, 3, 5, 7, 9];

  const coefficients = trainLinearRegression(X, y);
  const r2 = rSquared(X, y, coefficients);

  assert.ok(r2 > 0.99, `expected r2 > 0.99, got ${r2}`);
});

test("trainLinearRegression rejects empty or mismatched input", () => {
  assert.throws(() => trainLinearRegression([], []));
  assert.throws(() => trainLinearRegression([[1]], [1, 2]));
});
