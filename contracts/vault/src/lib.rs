#![no_std]

//! Synthetic local vault fixture modelling deposits, strategy allocation,
//! reported profit/loss and share redemption for the DeFindex collection.
//! NOT upstream DeFindex bytecode.

use soroban_sdk::{contract, contracterror, contractimpl, symbol_short, Address, Env, Map};

#[contracterror]
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
#[repr(u32)]
pub enum VaultError {
    Unauthorized = 1,
    InsufficientShares = 2,
    InvalidAmount = 3,
}

#[contract]
pub struct LocalVault;

fn total_assets(env: &Env) -> i128 {
    env.storage().instance().get(&symbol_short!("assets")).unwrap_or(0)
}
fn total_shares(env: &Env) -> i128 {
    env.storage().instance().get(&symbol_short!("shares")).unwrap_or(0)
}
fn shares(env: &Env) -> Map<Address, i128> {
    env.storage().instance().get(&symbol_short!("sh")).unwrap_or(Map::new(env))
}
fn allocations(env: &Env) -> Map<u32, i128> {
    env.storage().instance().get(&symbol_short!("alloc")).unwrap_or(Map::new(env))
}

#[contractimpl]
impl LocalVault {
    pub fn initialize(env: Env, manager: Address) {
        manager.require_auth();
        env.storage().instance().set(&symbol_short!("manager"), &manager);
        env.storage().instance().set(&symbol_short!("assets"), &0i128);
        env.storage().instance().set(&symbol_short!("shares"), &0i128);
    }

    pub fn deposit(env: Env, user: Address, amount: i128) -> Result<i128, VaultError> {
        user.require_auth();
        if amount <= 0 {
            return Err(VaultError::InvalidAmount);
        }
        let ta = total_assets(&env);
        let ts = total_shares(&env);
        let minted = if ts == 0 || ta == 0 { amount } else { amount * ts / ta };
        if minted <= 0 {
            return Err(VaultError::InvalidAmount);
        }
        let mut sh = shares(&env);
        sh.set(user.clone(), sh.get(user.clone()).unwrap_or(0) + minted);
        env.storage().instance().set(&symbol_short!("sh"), &sh);
        env.storage().instance().set(&symbol_short!("assets"), &(ta + amount));
        env.storage().instance().set(&symbol_short!("shares"), &(ts + minted));
        Ok(minted)
    }

    pub fn allocate(env: Env, manager: Address, strategy: u32, amount: i128) -> Result<(), VaultError> {
        let stored: Address = env.storage().instance().get(&symbol_short!("manager")).unwrap();
        manager.require_auth();
        if manager != stored {
            return Err(VaultError::Unauthorized);
        }
        if amount <= 0 || amount > total_assets(&env) {
            return Err(VaultError::InvalidAmount);
        }
        let mut map = allocations(&env);
        map.set(strategy, map.get(strategy).unwrap_or(0) + amount);
        env.storage().instance().set(&symbol_short!("alloc"), &map);
        Ok(())
    }

    pub fn report(env: Env, manager: Address, delta: i128) -> Result<(), VaultError> {
        let stored: Address = env.storage().instance().get(&symbol_short!("manager")).unwrap();
        manager.require_auth();
        if manager != stored {
            return Err(VaultError::Unauthorized);
        }
        let next = total_assets(&env) + delta;
        env.storage().instance().set(&symbol_short!("assets"), &(if next < 0 { 0 } else { next }));
        Ok(())
    }

    pub fn redeem(env: Env, user: Address, amount_shares: i128) -> Result<i128, VaultError> {
        user.require_auth();
        let mut sh = shares(&env);
        let owned = sh.get(user.clone()).unwrap_or(0);
        if amount_shares <= 0 || amount_shares > owned {
            return Err(VaultError::InsufficientShares);
        }
        let ts = total_shares(&env);
        let ta = total_assets(&env);
        let payout = amount_shares * ta / ts;
        sh.set(user, owned - amount_shares);
        env.storage().instance().set(&symbol_short!("sh"), &sh);
        env.storage().instance().set(&symbol_short!("shares"), &(ts - amount_shares));
        env.storage().instance().set(&symbol_short!("assets"), &(ta - payout));
        Ok(payout)
    }

    pub fn total_assets(env: Env) -> i128 {
        total_assets(&env)
    }

    pub fn total_shares(env: Env) -> i128 {
        total_shares(&env)
    }

    pub fn shares_of(env: Env, user: Address) -> i128 {
        shares(&env).get(user).unwrap_or(0)
    }

    pub fn assets_of(env: Env, user: Address) -> i128 {
        let ts = total_shares(&env);
        if ts == 0 {
            0
        } else {
            shares(&env).get(user).unwrap_or(0) * total_assets(&env) / ts
        }
    }

    pub fn allocation_of(env: Env, strategy: u32) -> i128 {
        allocations(&env).get(strategy).unwrap_or(0)
    }
}

// Full Orbit candidate. Keep the same storage layout and authorization as
// deposit. Returning a contract error rolls back the entire invocation.
#[cfg(feature = "min-shares")]
#[soroban_sdk::contractevent]
pub struct DepositAccepted {
    #[topic]
    pub user: Address,
    pub amount: i128,
    pub minted: i128,
}

#[cfg(feature = "min-shares")]
#[contractimpl]
impl LocalVault {
    pub fn deposit_min(
        env: Env,
        user: Address,
        amount: i128,
        min_shares: i128,
    ) -> Result<i128, VaultError> {
        if min_shares <= 0 {
            return Err(VaultError::InvalidAmount);
        }
        let minted = Self::deposit(env.clone(), user.clone(), amount)?;
        if minted < min_shares {
            return Err(VaultError::InvalidAmount);
        }
        DepositAccepted { user, amount, minted }.publish(&env);
        Ok(minted)
    }
}
