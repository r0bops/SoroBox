#![no_std]

//! Synthetic local lending-market fixture modelling collateralized borrowing
//! and liquidation for the Blend collection. This is NOT upstream Blend bytecode.

use soroban_sdk::{contract, contracterror, contractimpl, symbol_short, Address, Env, Map};

#[contracterror]
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
#[repr(u32)]
pub enum MarketError {
    UnsafeBorrow = 1,
    NotLiquidatable = 2,
    Unauthorized = 3,
    InvalidAmount = 4,
}

#[contract]
pub struct LendingMarket;

fn collateral(env: &Env) -> Map<Address, i128> {
    env.storage().instance().get(&symbol_short!("coll")).unwrap_or(Map::new(env))
}

fn debt(env: &Env) -> Map<Address, i128> {
    env.storage().instance().get(&symbol_short!("debt")).unwrap_or(Map::new(env))
}

fn price(env: &Env) -> i128 {
    env.storage().instance().get(&symbol_short!("price")).unwrap_or(1000)
}

fn health_value(env: &Env, account: &Address) -> i128 {
    let c = collateral(env).get(account.clone()).unwrap_or(0);
    let d = debt(env).get(account.clone()).unwrap_or(0);
    c * price(env) - d * 1000
}

#[contractimpl]
impl LendingMarket {
    pub fn initialize(env: Env, admin: Address) {
        admin.require_auth();
        env.storage().instance().set(&symbol_short!("admin"), &admin);
        env.storage().instance().set(&symbol_short!("price"), &1000i128);
    }

    pub fn set_price(env: Env, new_price: i128) -> Result<(), MarketError> {
        let admin: Address = env.storage().instance().get(&symbol_short!("admin")).unwrap();
        admin.require_auth();
        if new_price <= 0 {
            return Err(MarketError::InvalidAmount);
        }
        env.storage().instance().set(&symbol_short!("price"), &new_price);
        Ok(())
    }

    pub fn supply(env: Env, account: Address, amount: i128) -> Result<(), MarketError> {
        account.require_auth();
        if amount <= 0 {
            return Err(MarketError::InvalidAmount);
        }
        let mut map = collateral(&env);
        let next = map.get(account.clone()).unwrap_or(0) + amount;
        map.set(account, next);
        env.storage().instance().set(&symbol_short!("coll"), &map);
        Ok(())
    }

    pub fn borrow(env: Env, account: Address, amount: i128) -> Result<(), MarketError> {
        account.require_auth();
        if amount <= 0 {
            return Err(MarketError::InvalidAmount);
        }
        let mut map = debt(&env);
        let next = map.get(account.clone()).unwrap_or(0) + amount;
        let coll = collateral(&env).get(account.clone()).unwrap_or(0);
        if coll * price(&env) < next * 1000 {
            return Err(MarketError::UnsafeBorrow);
        }
        map.set(account, next);
        env.storage().instance().set(&symbol_short!("debt"), &map);
        Ok(())
    }

    pub fn repay(env: Env, account: Address, amount: i128) -> Result<(), MarketError> {
        account.require_auth();
        if amount <= 0 {
            return Err(MarketError::InvalidAmount);
        }
        let mut map = debt(&env);
        let current = map.get(account.clone()).unwrap_or(0);
        let next = if amount >= current { 0 } else { current - amount };
        map.set(account, next);
        env.storage().instance().set(&symbol_short!("debt"), &map);
        Ok(())
    }

    pub fn liquidate(env: Env, account: Address) -> Result<(), MarketError> {
        if health_value(&env, &account) >= 0 {
            return Err(MarketError::NotLiquidatable);
        }
        let mut c = collateral(&env);
        let mut d = debt(&env);
        c.set(account.clone(), 0);
        d.set(account, 0);
        env.storage().instance().set(&symbol_short!("coll"), &c);
        env.storage().instance().set(&symbol_short!("debt"), &d);
        Ok(())
    }

    pub fn price(env: Env) -> i128 {
        price(&env)
    }

    pub fn collateral_of(env: Env, account: Address) -> i128 {
        collateral(&env).get(account).unwrap_or(0)
    }

    pub fn debt_of(env: Env, account: Address) -> i128 {
        debt(&env).get(account).unwrap_or(0)
    }

    pub fn health(env: Env, account: Address) -> i128 {
        health_value(&env, &account)
    }
}
