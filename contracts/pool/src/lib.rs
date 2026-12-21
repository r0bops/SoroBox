#![no_std]

//! Synthetic local constant-product pool fixture modelling liquidity and swap
//! flows for the Soroswap and Aquarius collections. NOT upstream protocol bytecode.

use soroban_sdk::{contract, contracterror, contractimpl, symbol_short, Address, Env, Map};

#[contracterror]
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
#[repr(u32)]
pub enum PoolError {
    Slippage = 1,
    InsufficientLiquidity = 2,
    InvalidAmount = 3,
}

#[contract]
pub struct LocalPool;

fn reserve_a(env: &Env) -> i128 {
    env.storage().instance().get(&symbol_short!("ra")).unwrap_or(0)
}
fn reserve_b(env: &Env) -> i128 {
    env.storage().instance().get(&symbol_short!("rb")).unwrap_or(0)
}
fn total_shares(env: &Env) -> i128 {
    env.storage().instance().get(&symbol_short!("ts")).unwrap_or(0)
}
fn shares_map(env: &Env) -> Map<Address, i128> {
    env.storage().instance().get(&symbol_short!("sh")).unwrap_or(Map::new(env))
}

fn quote(env: &Env, amount_in: i128) -> i128 {
    let ra = reserve_a(env);
    let rb = reserve_b(env);
    amount_in * rb / (ra + amount_in)
}

#[contractimpl]
impl LocalPool {
    pub fn initialize(env: Env, amount_a: i128, amount_b: i128) -> Result<(), PoolError> {
        if amount_a <= 0 || amount_b <= 0 {
            return Err(PoolError::InvalidAmount);
        }
        env.storage().instance().set(&symbol_short!("ra"), &amount_a);
        env.storage().instance().set(&symbol_short!("rb"), &amount_b);
        env.storage().instance().set(&symbol_short!("ts"), &0i128);
        Ok(())
    }

    pub fn add_liquidity(env: Env, provider: Address, amount_a: i128, amount_b: i128) -> Result<i128, PoolError> {
        provider.require_auth();
        if amount_a <= 0 || amount_b <= 0 {
            return Err(PoolError::InvalidAmount);
        }
        let ra = reserve_a(&env);
        let rb = reserve_b(&env);
        let ts = total_shares(&env);
        let shares = if ts == 0 {
            amount_a + amount_b
        } else {
            let sa = amount_a * ts / ra;
            let sb = amount_b * ts / rb;
            if sa < sb { sa } else { sb }
        };
        if shares <= 0 {
            return Err(PoolError::InvalidAmount);
        }
        let mut map = shares_map(&env);
        let next = map.get(provider.clone()).unwrap_or(0) + shares;
        map.set(provider, next);
        env.storage().instance().set(&symbol_short!("sh"), &map);
        env.storage().instance().set(&symbol_short!("ra"), &(ra + amount_a));
        env.storage().instance().set(&symbol_short!("rb"), &(rb + amount_b));
        env.storage().instance().set(&symbol_short!("ts"), &(ts + shares));
        Ok(shares)
    }

    pub fn quote_a_for_b(env: Env, amount_in: i128) -> Result<i128, PoolError> {
        if amount_in <= 0 {
            return Err(PoolError::InvalidAmount);
        }
        Ok(quote(&env, amount_in))
    }

    pub fn swap_a_for_b(env: Env, trader: Address, amount_in: i128, min_out: i128) -> Result<i128, PoolError> {
        trader.require_auth();
        if amount_in <= 0 {
            return Err(PoolError::InvalidAmount);
        }
        let out = quote(&env, amount_in);
        if out < min_out || out <= 0 {
            return Err(PoolError::Slippage);
        }
        let ra = reserve_a(&env);
        let rb = reserve_b(&env);
        if out >= rb {
            return Err(PoolError::InsufficientLiquidity);
        }
        env.storage().instance().set(&symbol_short!("ra"), &(ra + amount_in));
        env.storage().instance().set(&symbol_short!("rb"), &(rb - out));
        Ok(out)
    }

    pub fn remove_liquidity(env: Env, provider: Address, shares: i128) -> Result<i128, PoolError> {
        provider.require_auth();
        if shares <= 0 {
            return Err(PoolError::InsufficientLiquidity);
        }
        let mut map = shares_map(&env);
        let owned = map.get(provider.clone()).unwrap_or(0);
        if shares > owned {
            return Err(PoolError::InsufficientLiquidity);
        }
        let ts = total_shares(&env);
        let out_a = shares * reserve_a(&env) / ts;
        let out_b = shares * reserve_b(&env) / ts;
        map.set(provider, owned - shares);
        env.storage().instance().set(&symbol_short!("sh"), &map);
        env.storage().instance().set(&symbol_short!("ts"), &(ts - shares));
        env.storage().instance().set(&symbol_short!("ra"), &(reserve_a(&env) - out_a));
        env.storage().instance().set(&symbol_short!("rb"), &(reserve_b(&env) - out_b));
        Ok(out_a)
    }

    pub fn reserve_a(env: Env) -> i128 {
        reserve_a(&env)
    }

    pub fn reserve_b(env: Env) -> i128 {
        reserve_b(&env)
    }

    pub fn shares_of(env: Env, provider: Address) -> i128 {
        shares_map(&env).get(provider).unwrap_or(0)
    }
}
