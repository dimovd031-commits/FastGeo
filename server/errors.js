/** Грешка што безбедно може да се прати до клиентот (само кодот). */
export class GameError extends Error {
  constructor(code, message) {
    super(message ?? code);
    this.code = code;
  }
}
