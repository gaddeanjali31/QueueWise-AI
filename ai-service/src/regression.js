/*
 * Minimal, dependency-free multiple linear regression.
 *
 * Trains y ~= b0 + b1*x1 + b2*x2 + ... via ordinary least squares,
 * solved with the normal equation: beta = (X^T X)^-1 X^T y
 *
 * This is intentionally implemented with plain arrays (no external
 * ML library) so the whole model is auditable and testable without
 * any network access. A tiny ridge term (lambda) is added to the
 * diagonal to keep the matrix invertible when features are collinear
 * or the sample size is small.
 */

const LAMBDA = 1e-6;

// Add a leading 1s column for the intercept term.
const withIntercept = (X) => X.map((row) => [1, ...row]);

const transpose = (M) => M[0].map((_, colIndex) => M.map((row) => row[colIndex]));

const multiply = (A, B) => {
  const result = [];
  for (let i = 0; i < A.length; i++) {
    const row = [];
    for (let j = 0; j < B[0].length; j++) {
      let sum = 0;
      for (let k = 0; k < B.length; k++) {
        sum += A[i][k] * B[k][j];
      }
      row.push(sum);
    }
    result.push(row);
  }
  return result;
};

// Gauss-Jordan matrix inversion.
const invert = (M) => {
  const n = M.length;
  const augmented = M.map((row, i) => [
    ...row,
    ...Array.from({ length: n }, (_, j) => (i === j ? 1 : 0)),
  ]);

  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    for (let row = col + 1; row < n; row++) {
      if (Math.abs(augmented[row][col]) > Math.abs(augmented[pivotRow][col])) {
        pivotRow = row;
      }
    }

    if (Math.abs(augmented[pivotRow][col]) < 1e-12) {
      throw new Error("Matrix is singular and cannot be inverted");
    }

    [augmented[col], augmented[pivotRow]] = [augmented[pivotRow], augmented[col]];

    const pivotValue = augmented[col][col];
    for (let j = 0; j < 2 * n; j++) {
      augmented[col][j] /= pivotValue;
    }

    for (let row = 0; row < n; row++) {
      if (row === col) continue;
      const factor = augmented[row][col];
      for (let j = 0; j < 2 * n; j++) {
        augmented[row][j] -= factor * augmented[col][j];
      }
    }
  }

  return augmented.map((row) => row.slice(n));
};

/*
 * Train coefficients for y ~= b0 + b1*x1 + ... + bn*xn
 *
 * @param {number[][]} X - feature rows, e.g. [[hour, dayOfWeek, peopleAhead], ...]
 * @param {number[]} y - target values, e.g. actualWaitTime in minutes
 * @returns {number[]} coefficients [intercept, b1, b2, ...]
 */
const trainLinearRegression = (X, y) => {
  if (!Array.isArray(X) || !Array.isArray(y) || X.length === 0 || X.length !== y.length) {
    throw new Error("trainLinearRegression requires non-empty X and y of equal length");
  }

  const Xi = withIntercept(X);
  const Xt = transpose(Xi);
  const XtX = multiply(Xt, Xi);

  // Ridge regularization on the diagonal (not applied to the intercept term).
  for (let i = 1; i < XtX.length; i++) {
    XtX[i][i] += LAMBDA;
  }

  const XtXInv = invert(XtX);
  const XtY = multiply(Xt, y.map((v) => [v]));
  const beta = multiply(XtXInv, XtY);

  return beta.map((row) => row[0]);
};

/*
 * Predict a single value from trained coefficients.
 * @param {number[]} coefficients - [intercept, b1, b2, ...] from trainLinearRegression
 * @param {number[]} features - [x1, x2, ...] matching the training feature order
 */
const predict = (coefficients, features) => {
  if (!Array.isArray(coefficients) || coefficients.length !== features.length + 1) {
    throw new Error("Coefficient/feature length mismatch");
  }

  return coefficients.reduce(
    (sum, coef, index) => sum + coef * (index === 0 ? 1 : features[index - 1]),
    0
  );
};

/*
 * R^2 (coefficient of determination) - used only to report model quality,
 * never to gate whether a prediction is returned.
 */
const rSquared = (X, y, coefficients) => {
  const yMean = y.reduce((a, b) => a + b, 0) / y.length;
  let ssRes = 0;
  let ssTot = 0;

  X.forEach((row, i) => {
    const predicted = predict(coefficients, row);
    ssRes += (y[i] - predicted) ** 2;
    ssTot += (y[i] - yMean) ** 2;
  });

  if (ssTot === 0) return 1;

  return 1 - ssRes / ssTot;
};

module.exports = {
  trainLinearRegression,
  predict,
  rSquared,
};
