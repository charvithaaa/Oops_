import bcrypt from 'bcryptjs';
import { SignJWT } from 'jose';
import { User } from '../models/user.js';
import { HttpError } from '../middleware/errors.js';
import { audience, issuer } from '../middleware/require-auth.js';

const passwordRounds = 12;
const dummyPasswordHash = bcrypt.hash('not-a-valid-user-password', passwordRounds);

function publicUser(user) {
  return {
    id: user.id ?? user._id.toString(),
    email: user.email,
    displayName: user.displayName,
  };
}

async function createAccessToken(user, jwtSecret) {
  return new SignJWT({ email: user.email, displayName: user.displayName })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(user.id ?? user._id.toString())
    .setIssuer(issuer)
    .setAudience(audience)
    .setIssuedAt()
    .setExpirationTime('15m')
    .sign(new TextEncoder().encode(jwtSecret));
}

export async function registerUser({ email, displayName, password }, jwtSecret) {
  const passwordHash = await bcrypt.hash(password, passwordRounds);
  try {
    const user = await User.create({ email, displayName, passwordHash });
    return {
      user: publicUser(user),
      token: await createAccessToken(user, jwtSecret),
    };
  } catch (error) {
    if (error.code === 11000 && error.keyPattern?.email) {
      throw new HttpError(409, 'EMAIL_ALREADY_REGISTERED', 'An account with this email already exists');
    }
    throw error;
  }
}

export async function loginUser({ email, password }, jwtSecret) {
  const user = await User.findOne({ email }).select('+passwordHash');
  const passwordHash = user?.passwordHash ?? (await dummyPasswordHash);
  const passwordMatches = await bcrypt.compare(password, passwordHash);
  if (!user || !passwordMatches) {
    throw new HttpError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
  }
  return {
    user: publicUser(user),
    token: await createAccessToken(user, jwtSecret),
  };
}

export async function findPublicUser(userId) {
  const user = await User.findById(userId).select('email displayName');
  if (!user) throw new HttpError(401, 'UNAUTHENTICATED', 'Authentication is required');
  return publicUser(user);
}
