#![no_std]

//! Local deposit boundary fixture for SoroBox test suites.
//!
//! A fresh deployment starts with an account balance of `initial` and an empty
//! vault. `deposit` rejects negative and zero amounts and amounts above the
//! account balance, returning the declared contract error codes used by the
//! reference matrix in fixtures/suites/deposits.json.

use soroban_sdk::{contract, contracterror, contractimpl, symbol_short, Env};

#[contracterror]
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
#[repr(u32)]
pub enum DepositError {
    NegativeAmount = 1,
    ZeroAmount = 2,
    InsufficientBalance = 3,
}

#[contract]
pub struct DepositVault;

fn account(env: &Env) -> i128 {
    env.storage()
        .instance()
        .get(&symbol_short!("account"))
        .unwrap_or(0)
}

fn vault(env: &Env) -> i128 {
    env.storage()
        .instance()
        .get(&symbol_short!("vault"))
        .unwrap_or(0)
}

#[contractimpl]
impl DepositVault {
    pub fn __constructor(env: Env, initial: i128) {
        assert!(initial > 0);
        env.storage().instance().set(&symbol_short!("account"), &initial);
        env.storage().instance().set(&symbol_short!("vault"), &0i128);
    }

    pub fn deposit(env: Env, amount: i128) -> Result<(), DepositError> {
        if amount < 0 {
            return Err(DepositError::NegativeAmount);
        }
        if amount == 0 {
            return Err(DepositError::ZeroAmount);
        }
        let available = account(&env);
        if amount > available {
            return Err(DepositError::InsufficientBalance);
        }
        env.storage()
            .instance()
            .set(&symbol_short!("account"), &(available - amount));
        env.storage()
            .instance()
            .set(&symbol_short!("vault"), &(vault(&env) + amount));
        Ok(())
    }

    pub fn account_balance(env: Env) -> i128 {
        account(&env)
    }

    pub fn vault_balance(env: Env) -> i128 {
        vault(&env)
    }
}
