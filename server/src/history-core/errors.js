export class HistoryCoreError extends Error {
  constructor(code, message, details) {
    super(message);
    this.name = 'HistoryCoreError';
    this.code = code;
    this.details = details;
  }
}
